export const MAX_ALLOWED_PASTE_LINES = 5;

export const AUTO_CLOSE_PAIRS: Record<string, string> = {
  '{': '}',
  '(': ')',
  '[': ']',
  '"': '"',
  "'": "'",
};

const CLOSING_CHARS = new Set(['}', ')', ']', '"', "'"]);

export interface SmartKeyResult {
  handled: boolean;
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface CodeSuggestionItem {
  label: string;
  insertText: string;
  kind: 'keyword' | 'snippet' | 'builtin' | 'identifier';
  detail?: string;
  cursorOffset?: number;
}

/**
 * Đếm số dòng thực tế của văn bản được dán (chuẩn hóa CRLF/CR và bỏ qua tối đa 1 dấu xuống dòng cuối cùng).
 */
export function countPasteLines(text: string): number {
  if (!text) return 0;
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  if (trimmed.length === 0) return 1;
  return trimmed.split('\n').length;
}

/**
 * Xử lý tự động đóng ngoặc/nháy, bỏ qua ngoặc đóng, Enter giữa cặp ngoặc, Backspace cặp rỗng, và Shift+Tab.
 */
export function applyAutoCloseOrSmartKey(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  key: string,
  shiftKey = false
): SmartKeyResult {
  // 1. Shift+Tab: giảm thụt lề 4 spaces (hoặc 1 tab) ở đầu dòng hiện tại
  if (key === 'Tab' && shiftKey) {
    const lineStart = value.lastIndexOf('\n', Math.max(0, selectionStart - 1)) + 1;
    const linePrefix = value.slice(lineStart);
    let removeCount = 0;
    if (linePrefix.startsWith('    ')) removeCount = 4;
    else if (linePrefix.startsWith('\t')) removeCount = 1;
    else {
      const m = linePrefix.match(/^ {1,3}/);
      if (m) removeCount = m[0].length;
    }
    if (removeCount > 0) {
      const nextValue = value.slice(0, lineStart) + value.slice(lineStart + removeCount);
      const nextPos = Math.max(lineStart, selectionStart - removeCount);
      return { handled: true, value: nextValue, selectionStart: nextPos, selectionEnd: nextPos };
    }
    return { handled: true, value, selectionStart, selectionEnd };
  }

  // 2. Backspace trong cặp ngoặc/nháy rỗng: {} () [] "" ''
  if (key === 'Backspace' && selectionStart === selectionEnd && selectionStart > 0) {
    const prevCh = value[selectionStart - 1];
    const nextCh = value[selectionStart];
    if (AUTO_CLOSE_PAIRS[prevCh] === nextCh) {
      const nextValue = value.slice(0, selectionStart - 1) + value.slice(selectionStart + 1);
      return {
        handled: true,
        value: nextValue,
        selectionStart: selectionStart - 1,
        selectionEnd: selectionStart - 1,
      };
    }
  }

  // 3. Enter giữa cặp ngoặc rỗng {|} hoặc (|) hoặc [|]
  if (key === 'Enter' && selectionStart === selectionEnd && selectionStart > 0) {
    const prevCh = value[selectionStart - 1];
    const nextCh = value[selectionStart];
    if ((prevCh === '{' && nextCh === '}') || (prevCh === '(' && nextCh === ')') || (prevCh === '[' && nextCh === ']')) {
      const lastBreak = value.lastIndexOf('\n', selectionStart - 1);
      const curLine = value.slice(lastBreak + 1, selectionStart);
      const indentMatch = curLine.match(/^[ \t]+/);
      const baseIndent = indentMatch ? indentMatch[0] : '';
      const innerIndent = baseIndent + '    ';
      const insert = `\n${innerIndent}\n${baseIndent}`;
      const nextValue = value.slice(0, selectionStart) + insert + value.slice(selectionEnd);
      const cursor = selectionStart + 1 + innerIndent.length;
      return {
        handled: true,
        value: nextValue,
        selectionStart: cursor,
        selectionEnd: cursor,
      };
    }
  }

  // 4. Overtype ký tự đóng nếu ký tự ngay sau con trỏ trùng với ký tự vừa gõ
  if (
    CLOSING_CHARS.has(key) &&
    selectionStart === selectionEnd &&
    value[selectionStart] === key
  ) {
    // Với dấu nháy " hoặc ', kiểm tra không bị escape bằng '\'
    if ((key === '"' || key === "'") && selectionStart > 0 && value[selectionStart - 1] === '\\') {
      return { handled: false, value, selectionStart, selectionEnd };
    }
    return {
      handled: true,
      value,
      selectionStart: selectionStart + 1,
      selectionEnd: selectionStart + 1,
    };
  }

  // 5. Mở cặp ngoặc / dấu nháy mới
  const closing = AUTO_CLOSE_PAIRS[key];
  if (closing) {
    if (selectionStart !== selectionEnd) {
      // Bọc đoạn văn bản đang bôi đen
      const selected = value.slice(selectionStart, selectionEnd);
      const nextValue =
        value.slice(0, selectionStart) + key + selected + closing + value.slice(selectionEnd);
      return {
        handled: true,
        value: nextValue,
        selectionStart: selectionStart + 1,
        selectionEnd: selectionEnd + 1,
      };
    }

    // Không tự nhân đôi dấu nháy nếu ngay trước đó là chữ/số (vd: don't) hoặc escape '\'
    if (key === '"' || key === "'") {
      const prevCh = selectionStart > 0 ? value[selectionStart - 1] : '';
      if (prevCh === '\\' || (key === "'" && /[A-Za-z0-9_]/.test(prevCh))) {
        return { handled: false, value, selectionStart, selectionEnd };
      }
    }

    const nextValue = value.slice(0, selectionStart) + key + closing + value.slice(selectionEnd);
    return {
      handled: true,
      value: nextValue,
      selectionStart: selectionStart + 1,
      selectionEnd: selectionStart + 1,
    };
  }

  return { handled: false, value, selectionStart, selectionEnd };
}

const CPP_SUGGESTIONS: CodeSuggestionItem[] = [
  { label: '#include <iostream>', insertText: '#include <iostream>', kind: 'snippet', detail: 'Header I/O chuẩn C++' },
  { label: '#include <vector>', insertText: '#include <vector>', kind: 'snippet', detail: 'Mảng động STL' },
  { label: '#include <algorithm>', insertText: '#include <algorithm>', kind: 'snippet', detail: 'Thư viện sort/find' },
  { label: 'using namespace std;', insertText: 'using namespace std;', kind: 'snippet', detail: 'Namespace chuẩn' },
  { label: 'int main()', insertText: 'int main() {\n    \n    return 0;\n}', kind: 'snippet', detail: 'Hàm main C/C++', cursorOffset: 16 },
  { label: 'cout << ', insertText: 'cout << ', kind: 'builtin', detail: 'In ra stdout' },
  { label: 'cin >> ', insertText: 'cin >> ', kind: 'builtin', detail: 'Đọc từ stdin' },
  { label: 'printf()', insertText: 'printf("");', kind: 'builtin', detail: 'In định dạng C', cursorOffset: 8 },
  { label: 'scanf()', insertText: 'scanf("", &);', kind: 'builtin', detail: 'Đọc định dạng C', cursorOffset: 7 },
  { label: 'for', insertText: 'for (int i = 0; i < n; i++) {\n    \n}', kind: 'snippet', detail: 'Vòng lặp for', cursorOffset: 34 },
  { label: 'while', insertText: 'while () {\n    \n}', kind: 'snippet', detail: 'Vòng lặp while', cursorOffset: 7 },
  { label: 'if', insertText: 'if () {\n    \n}', kind: 'snippet', detail: 'Điều kiện if', cursorOffset: 4 },
  { label: 'else', insertText: 'else {\n    \n}', kind: 'keyword', detail: 'Nhánh else', cursorOffset: 11 },
  { label: 'vector', insertText: 'vector<int> ', kind: 'builtin', detail: 'STL vector' },
  { label: 'string', insertText: 'string ', kind: 'keyword', detail: 'Kiểu chuỗi C++' },
  { label: 'return', insertText: 'return ', kind: 'keyword', detail: 'Trả về giá trị' },
  { label: 'struct', insertText: 'struct ', kind: 'keyword', detail: 'Cấu trúc dữ liệu' },
  { label: 'sort()', insertText: 'sort(.begin(), .end());', kind: 'builtin', detail: 'Sắp xếp STL', cursorOffset: 5 },
  { label: 'push_back()', insertText: 'push_back()', kind: 'builtin', detail: 'Thêm phần tử vào vector', cursorOffset: 10 },
  { label: 'endl', insertText: 'endl', kind: 'builtin', detail: 'Xuống dòng & flush' },
  { label: 'long long', insertText: 'long long ', kind: 'keyword', detail: 'Số nguyên 64-bit' },
  { label: 'getline()', insertText: 'getline(cin, );', kind: 'builtin', detail: 'Đọc cả dòng chuỗi', cursorOffset: 13 },
];

const PYTHON_SUGGESTIONS: CodeSuggestionItem[] = [
  { label: 'def', insertText: 'def ():', kind: 'snippet', detail: 'Khai báo hàm', cursorOffset: 4 },
  { label: 'class', insertText: 'class :', kind: 'keyword', detail: 'Khai báo lớp', cursorOffset: 6 },
  { label: 'for', insertText: 'for i in range():\n    ', kind: 'snippet', detail: 'Vòng lặp for range', cursorOffset: 15 },
  { label: 'while', insertText: 'while :\n    ', kind: 'snippet', detail: 'Vòng lặp while', cursorOffset: 6 },
  { label: 'if', insertText: 'if :\n    ', kind: 'snippet', detail: 'Điều kiện if', cursorOffset: 3 },
  { label: 'elif', insertText: 'elif :\n    ', kind: 'keyword', detail: 'Nhánh elif', cursorOffset: 5 },
  { label: 'else:', insertText: 'else:\n    ', kind: 'keyword', detail: 'Nhánh else' },
  { label: 'print()', insertText: 'print()', kind: 'builtin', detail: 'In ra màn hình', cursorOffset: 6 },
  { label: 'input()', insertText: 'input()', kind: 'builtin', detail: 'Đọc chuỗi từ stdin', cursorOffset: 6 },
  { label: 'range()', insertText: 'range()', kind: 'builtin', detail: 'Dãy số nguyên', cursorOffset: 6 },
  { label: 'len()', insertText: 'len()', kind: 'builtin', detail: 'Độ dài đối tượng', cursorOffset: 4 },
  { label: 'enumerate()', insertText: 'enumerate()', kind: 'builtin', detail: 'Duyệt kèm chỉ số', cursorOffset: 10 },
  { label: 'sorted()', insertText: 'sorted()', kind: 'builtin', detail: 'Trả về danh sách đã sắp xếp', cursorOffset: 7 },
  { label: 'append()', insertText: 'append()', kind: 'builtin', detail: 'Thêm phần tử vào list', cursorOffset: 7 },
  { label: 'return', insertText: 'return ', kind: 'keyword', detail: 'Trả về kết quả' },
  { label: 'import', insertText: 'import ', kind: 'keyword', detail: 'Nạp module' },
  { label: 'from', insertText: 'from  import ', kind: 'keyword', detail: 'Nạp thành phần module', cursorOffset: 5 },
  { label: 'try', insertText: 'try:\n    \nexcept Exception as e:\n    ', kind: 'snippet', detail: 'Bắt ngoại lệ', cursorOffset: 9 },
  { label: 'lambda', insertText: 'lambda x: ', kind: 'keyword', detail: 'Hàm ẩn danh' },
];

const JAVA_SUGGESTIONS: CodeSuggestionItem[] = [
  { label: 'public static void main', insertText: 'public static void main(String[] args) {\n    \n}', kind: 'snippet', detail: 'Điểm bắt đầu chương trình Java', cursorOffset: 45 },
  { label: 'System.out.println()', insertText: 'System.out.println();', kind: 'builtin', detail: 'In dòng ra console', cursorOffset: 19 },
  { label: 'System.out.print()', insertText: 'System.out.print();', kind: 'builtin', detail: 'In không xuống dòng', cursorOffset: 17 },
  { label: 'Scanner', insertText: 'Scanner sc = new Scanner(System.in);', kind: 'snippet', detail: 'Đọc dữ liệu đầu vào' },
  { label: 'import java.util.*;', insertText: 'import java.util.*;', kind: 'snippet', detail: 'Import thư viện util' },
  { label: 'ArrayList', insertText: 'ArrayList<Integer> ', kind: 'builtin', detail: 'Danh sách động Java' },
  { label: 'HashMap', insertText: 'HashMap<String, Integer> ', kind: 'builtin', detail: 'Bảng băm Key-Value' },
  { label: 'for', insertText: 'for (int i = 0; i < n; i++) {\n    \n}', kind: 'snippet', detail: 'Vòng lặp for', cursorOffset: 34 },
  { label: 'while', insertText: 'while () {\n    \n}', kind: 'snippet', detail: 'Vòng lặp while', cursorOffset: 7 },
  { label: 'if', insertText: 'if () {\n    \n}', kind: 'snippet', detail: 'Điều kiện if', cursorOffset: 4 },
  { label: 'else', insertText: 'else {\n    \n}', kind: 'keyword', detail: 'Nhánh else', cursorOffset: 11 },
  { label: 'public', insertText: 'public ', kind: 'keyword', detail: 'Modifier public' },
  { label: 'private', insertText: 'private ', kind: 'keyword', detail: 'Modifier private' },
  { label: 'return', insertText: 'return ', kind: 'keyword', detail: 'Trả về giá trị' },
  { label: 'String', insertText: 'String ', kind: 'keyword', detail: 'Kiểu chuỗi Java' },
  { label: 'Arrays.sort()', insertText: 'Arrays.sort();', kind: 'builtin', detail: 'Sắp xếp mảng', cursorOffset: 12 },
];

export function extractCurrentWordPrefix(code: string, cursorPos: number): { prefix: string; start: number } {
  const before = code.slice(0, cursorPos);
  const match = before.match(/([A-Za-z_#][A-Za-z0-9_.]*)$/);
  if (!match) return { prefix: '', start: cursorPos };
  return { prefix: match[1], start: cursorPos - match[1].length };
}

export function getCodeSuggestions(
  code: string,
  cursorPos: number,
  language: string,
  forceOpen = false
): CodeSuggestionItem[] {
  const { prefix } = extractCurrentWordPrefix(code, cursorPos);
  if (!forceOpen && prefix.length < 2 && !prefix.startsWith('#')) {
    return [];
  }

  const langLower = (language || 'cpp').toLowerCase();
  const baseDict = langLower.includes('py')
    ? PYTHON_SUGGESTIONS
    : langLower.includes('java')
    ? JAVA_SUGGESTIONS
    : CPP_SUGGESTIONS;

  // Thu thập tên biến/hàm sinh viên đã viết trong chính bài làm
  const seenLabels = new Set(baseDict.map((d) => d.label));
  const identifierMatches = code.match(/\b[A-Za-z_][A-Za-z0-9_]{2,}\b/g) || [];
  const dynamicItems: CodeSuggestionItem[] = [];
  for (const ident of identifierMatches) {
    if (ident === prefix || seenLabels.has(ident)) continue;
    seenLabels.add(ident);
    dynamicItems.push({
      label: ident,
      insertText: ident,
      kind: 'identifier',
      detail: 'Định danh trong bài',
    });
  }

  const allItems = [...baseDict, ...dynamicItems];
  const q = prefix.toLowerCase();
  if (!q) return allItems.slice(0, 8);

  const prefixMatched = allItems.filter((item) => item.label.toLowerCase().startsWith(q));
  const substringMatched = allItems.filter(
    (item) => !item.label.toLowerCase().startsWith(q) && item.label.toLowerCase().includes(q)
  );
  return [...prefixMatched, ...substringMatched].slice(0, 8);
}
