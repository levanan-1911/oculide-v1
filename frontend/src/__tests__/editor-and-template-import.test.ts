import { describe, it, expect } from 'vitest';
import {
  MAX_ALLOWED_PASTE_LINES,
  applyAutoCloseOrSmartKey,
  countPasteLines,
  getCodeSuggestions,
} from '@/utils/codeEditorAssist';
import {
  SAMPLE_TEMPLATE_DATA,
  buildExamTemplateCsvText,
  buildExamTemplateDocxBytes,
  buildExamTemplateXlsxBytes,
  parseCsvRowsMultiline,
  parseExamTemplateFile,
} from '@/utils/examTemplateImport';

describe('codeEditorAssist (5-line paste, auto-close brackets, VS Code suggestions)', () => {
  it('counts paste lines accurately including trailing newline', () => {
    expect(countPasteLines('')).toBe(0);
    expect(countPasteLines('int a = 1;')).toBe(1);
    expect(countPasteLines('a\nb\nc\nd\ne')).toBe(5);
    expect(countPasteLines('a\r\nb\r\nc\r\nd\r\ne\r\n')).toBe(5);
    expect(countPasteLines('1\n2\n3\n4\n5\n6')).toBe(6);
    expect(countPasteLines('1\n2\n3\n4\n5\n6') > MAX_ALLOWED_PASTE_LINES).toBe(true);
  });

  it('auto-closes brackets and quotes, overtypes closing chars, and expands Enter inside {}', () => {
    const brace = applyAutoCloseOrSmartKey('int main()', 10, 10, '{');
    expect(brace.handled).toBe(true);
    expect(brace.value).toBe('int main(){}');
    expect(brace.selectionStart).toBe(11);

    const enterInside = applyAutoCloseOrSmartKey('int main() {}', 12, 12, 'Enter');
    expect(enterInside.handled).toBe(true);
    expect(enterInside.value).toBe('int main() {\n    \n}');
    expect(enterInside.selectionStart).toBe(17);

    const overtype = applyAutoCloseOrSmartKey('foo()', 4, 4, ')');
    expect(overtype.handled).toBe(true);
    expect(overtype.selectionStart).toBe(5);

    const backspacePair = applyAutoCloseOrSmartKey('foo()', 4, 4, 'Backspace');
    expect(backspacePair.handled).toBe(true);
    expect(backspacePair.value).toBe('foo');

    const wrapSel = applyAutoCloseOrSmartKey('hello', 0, 5, '"');
    expect(wrapSel.handled).toBe(true);
    expect(wrapSel.value).toBe('"hello"');

    const outdent = applyAutoCloseOrSmartKey('    int x = 1;', 8, 8, 'Tab', true);
    expect(outdent.handled).toBe(true);
    expect(outdent.value).toBe('int x = 1;');
  });

  it('provides language-specific suggestions and student-defined identifiers', () => {
    const cppCode = 'int mySpecialSum = 0;\ncou';
    const cppSuggestions = getCodeSuggestions(cppCode, cppCode.length, 'cpp');
    expect(cppSuggestions.some((s) => s.label.startsWith('cout'))).toBe(true);

    const varSuggestions = getCodeSuggestions('int mySpecialSum = 0;\nmySpe', 27, 'cpp');
    expect(varSuggestions.some((s) => s.label === 'mySpecialSum' && s.kind === 'identifier')).toBe(true);

    const pySuggestions = getCodeSuggestions('pri', 3, 'python');
    expect(pySuggestions.some((s) => s.label === 'print()')).toBe(true);
  });
});

describe('examTemplateImport (XLSX, CSV, JSON, DOCX system templates)', () => {
  it('parses generated .xlsx template accurately', async () => {
    const bytes = buildExamTemplateXlsxBytes(SAMPLE_TEMPLATE_DATA);
    const file = {
      name: 'sample.xlsx',
      size: bytes.byteLength,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    } as unknown as File;

    const res = await parseExamTemplateFile(file);
    expect(res.errors).toEqual([]);
    expect(res.template?.title).toBe(SAMPLE_TEMPLATE_DATA.title);
    expect(res.template?.questions.length).toBe(2);
    expect(res.template?.questions[0].test_cases.length).toBe(2);
  });

  it('parses generated .csv template accurately including multiline test inputs', async () => {
    const csvText = buildExamTemplateCsvText(SAMPLE_TEMPLATE_DATA);
    const file = {
      name: 'sample.csv',
      size: csvText.length,
      text: async () => csvText,
    } as unknown as File;

    const res = await parseExamTemplateFile(file);
    expect(res.errors).toEqual([]);
    expect(res.template?.questions.length).toBe(2);
    expect(res.template?.questions[1].test_cases[0].input_data).toContain('\n');
  });

  it('parses generated .docx template accurately', async () => {
    const bytes = buildExamTemplateDocxBytes(SAMPLE_TEMPLATE_DATA);
    const file = {
      name: 'sample.docx',
      size: bytes.byteLength,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    } as unknown as File;

    const res = await parseExamTemplateFile(file);
    expect(res.errors).toEqual([]);
    expect(res.template?.title).toBe(SAMPLE_TEMPLATE_DATA.title);
    expect(res.template?.questions.length).toBe(2);
    expect(res.template?.questions[0].test_cases.length).toBe(2);
  });

  it('rejects JSON template when total question points exceed 10', async () => {
    const invalidJson = JSON.stringify({
      title: 'Đề quá điểm',
      type: 'lab',
      duration_minutes: 60,
      questions: [
        { title: 'Q1', max_points: 6, test_cases: [{ input_data: '1', expected_output: '1' }] },
        { title: 'Q2', max_points: 6, test_cases: [{ input_data: '2', expected_output: '2' }] },
      ],
    });
    const file = {
      name: 'invalid.json',
      size: invalidJson.length,
      text: async () => invalidJson,
    } as unknown as File;

    const res = await parseExamTemplateFile(file);
    expect(res.template).toBeNull();
    expect(res.errors.some((e) => e.includes('10 điểm'))).toBe(true);
  });

  it('parses semicolon-delimited CSV files exported by regional Excel', async () => {
    const semiCsv = [
      'MaDe;TenDe;LoaiDe;ThoiLuongPhut;NgonNgu;STT_Cau;TieuDeCau;DoKho;DiemToiDa;MoTaDeBai;TestInput;TestOutput;LaTestAn;DiemTest',
      'DE_SEMI;De kiem tra CSV cham phay;lab;60;cpp;1;Tinh tong 2 so;Dễ;5;Nhap a b;2 3;5;0;2',
      ';;;;;1;;;;;-1 4;3;1;3',
    ].join('\n');

    const rows = parseCsvRowsMultiline(semiCsv);
    expect(rows[0][0]).toBe('MaDe');
    expect(rows[0][6]).toBe('TieuDeCau');

    const file = {
      name: 'semi.csv',
      size: semiCsv.length,
      text: async () => semiCsv,
    } as unknown as File;

    const res = await parseExamTemplateFile(file);
    expect(res.errors).toEqual([]);
    expect(res.template?.title).toBe('De kiem tra CSV cham phay');
    expect(res.template?.questions.length).toBe(1);
    expect(res.template?.questions[0].test_cases.length).toBe(2);
  });
});
