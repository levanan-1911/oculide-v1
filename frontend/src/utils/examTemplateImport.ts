import { extractRowsFromXlsxBuffer } from '@/app/admin/classes/excelParser';

export type TemplateTypeValue = 'lab' | 'midterm' | 'final' | 'exam';

export interface ImportedTestCase {
  input_data: string;
  expected_output: string;
  is_hidden: boolean;
  points: number;
}

export interface ImportedQuestion {
  title: string;
  difficulty: 'Dễ' | 'Trung bình' | 'Khó';
  description: string;
  sample_input: string;
  sample_output: string;
  programming_language: string;
  max_points: number;
  test_cases: ImportedTestCase[];
}

export interface ParsedExamTemplatePayload {
  code?: string;
  title: string;
  type: TemplateTypeValue;
  category: string;
  language: string;
  duration_minutes: number;
  description: string;
  questions: ImportedQuestion[];
}

export interface ExamTemplateParseResult {
  file: File;
  format: 'xlsx' | 'csv' | 'json' | 'docx';
  template: ParsedExamTemplatePayload | null;
  errors: string[];
  warnings: string[];
}

// ─── CRC32 & ZERO-DEPENDENCY ZIP WRITER / READER ──────────────────────────────

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function createZipArchive(entries: Array<{ name: string; content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = encoder.encode(entry.content);
    const crc = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(localHeader.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    ldv.setUint16(8, 0, true); // method 0 = store
    ldv.setUint16(10, 0, true);
    ldv.setUint16(12, 0, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, dataBytes.length, true);
    ldv.setUint32(22, dataBytes.length, true);
    ldv.setUint16(26, nameBytes.length, true);
    ldv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(centralHeader.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint16(12, 0, true);
    cdv.setUint16(14, 0, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, dataBytes.length, true);
    cdv.setUint32(24, dataBytes.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(4, 0, true);
  edv.setUint16(6, 0, true);
  edv.setUint16(8, entries.length, true);
  edv.setUint16(10, entries.length, true);
  edv.setUint32(12, centralSize, true);
  edv.setUint32(16, offset, true);
  edv.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) {
    output.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    output.set(part, pos);
    pos += part.length;
  }
  output.set(eocd, pos);
  return output;
}

async function readZipEntryText(buffer: ArrayBuffer, targetPath: string): Promise<string | null> {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return null;

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  let ptr = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compressedSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);

    const entryName = new TextDecoder('utf-8').decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    if (entryName === targetPath && localHeaderOffset + 30 <= bytes.length) {
      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const compressedData = bytes.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) {
        return new TextDecoder('utf-8').decode(compressedData);
      }
      if (method === 8) {
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        writer.write(new Uint8Array(compressedData));
        writer.close();
        const decompressedBuffer = await new Response(ds.readable).arrayBuffer();
        return new TextDecoder('utf-8').decode(decompressedBuffer);
      }
    }
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function triggerBrowserDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ─── DỮ LIỆU MẪU CHUẨN HỆ THỐNG ──────────────────────────────────────────────

export const TEMPLATE_EXCEL_HEADERS = [
  'MaDe',
  'TenDe',
  'LoaiDe',
  'ThoiLuongPhut',
  'NgonNgu',
  'STT_Cau',
  'TieuDeCau',
  'DoKho',
  'DiemToiDa',
  'MoTaDeBai',
  'TestInput',
  'TestOutput',
  'LaTestAn',
  'DiemTest',
];

export const SAMPLE_TEMPLATE_DATA: ParsedExamTemplatePayload = {
  code: 'DE_MAU_01',
  title: 'Đề mẫu Cấu trúc dữ liệu & Giải thuật cơ bản',
  type: 'lab',
  category: 'Thực hành Lab',
  language: 'C++ / Python',
  duration_minutes: 90,
  description: 'Bộ đề mẫu chuẩn của hệ thống Oculide gồm 2 câu hỏi và test case công khai + ẩn.',
  questions: [
    {
      title: 'Tổng hai số nguyên',
      difficulty: 'Dễ',
      description: 'Nhập vào hai số nguyên a và b trên một dòng. In ra tổng a + b.',
      sample_input: '3 5',
      sample_output: '8',
      programming_language: 'C++ / Python',
      max_points: 4,
      test_cases: [
        { input_data: '3 5', expected_output: '8', is_hidden: false, points: 2 },
        { input_data: '-10 25', expected_output: '15', is_hidden: true, points: 2 },
      ],
    },
    {
      title: 'Tìm giá trị lớn nhất trong mảng',
      difficulty: 'Trung bình',
      description: 'Dòng đầu nhập số nguyên n (1 <= n <= 1000). Dòng hai nhập n số nguyên. In ra phần tử lớn nhất.',
      sample_input: '5\n1 9 3 7 2',
      sample_output: '9',
      programming_language: 'C++ / Python',
      max_points: 6,
      test_cases: [
        { input_data: '5\n1 9 3 7 2', expected_output: '9', is_hidden: false, points: 2 },
        { input_data: '3\n-5 -2 -9', expected_output: '-2', is_hidden: true, points: 4 },
      ],
    },
  ],
};

function buildTabularRows(tpl: ParsedExamTemplatePayload): string[][] {
  const rows: string[][] = [TEMPLATE_EXCEL_HEADERS];
  tpl.questions.forEach((q, qIdx) => {
    const tcs = q.test_cases.length > 0 ? q.test_cases : [{ input_data: '', expected_output: '', is_hidden: false, points: 1 }];
    tcs.forEach((tc, tcIdx) => {
      rows.push([
        qIdx === 0 && tcIdx === 0 ? tpl.code || '' : '',
        qIdx === 0 && tcIdx === 0 ? tpl.title : '',
        qIdx === 0 && tcIdx === 0 ? tpl.type : '',
        qIdx === 0 && tcIdx === 0 ? String(tpl.duration_minutes) : '',
        qIdx === 0 && tcIdx === 0 ? tpl.language : '',
        String(qIdx + 1),
        tcIdx === 0 ? q.title : '',
        tcIdx === 0 ? q.difficulty : '',
        tcIdx === 0 ? String(q.max_points) : '',
        tcIdx === 0 ? q.description : '',
        tc.input_data,
        tc.expected_output,
        tc.is_hidden ? '1' : '0',
        String(tc.points),
      ]);
    });
  });
  return rows;
}

function colIndexToLetters(idx: number): string {
  let n = idx + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

export function buildExamTemplateXlsxBytes(tpl: ParsedExamTemplatePayload = SAMPLE_TEMPLATE_DATA): Uint8Array {
  const rows = buildTabularRows(tpl);
  const sheetRowsXml = rows
    .map((r, rIdx) => {
      const cellsXml = r
        .map((val, cIdx) => {
          const ref = `${colIndexToLetters(cIdx)}${rIdx + 1}`;
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rIdx + 1}">${cellsXml}</row>`;
    })
    .join('');

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '</Types>';

  const relsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="DeThi" sheetId="1" r:id="rId1"/></sheets>' +
    '</workbook>';

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '</Relationships>';

  const sheet1Xml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetData>${sheetRowsXml}</sheetData>` +
    '</worksheet>';

  return createZipArchive([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: relsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/worksheets/sheet1.xml', content: sheet1Xml },
  ]);
}

export function downloadExamTemplateXlsx() {
  const bytes = buildExamTemplateXlsxBytes(SAMPLE_TEMPLATE_DATA);
  const blob = new Blob([new Uint8Array(bytes)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBrowserDownload(blob, 'khung_mau_de_thi_oculide.xlsx');
}

export function buildExamTemplateCsvText(tpl: ParsedExamTemplatePayload = SAMPLE_TEMPLATE_DATA): string {
  const rows = buildTabularRows(tpl);
  const escapeCsv = (val: string) => {
    const s = String(val ?? '');
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  return '\uFEFF' + rows.map((r) => r.map(escapeCsv).join(',')).join('\r\n');
}

export function downloadExamTemplateCsv() {
  const csv = buildExamTemplateCsvText(SAMPLE_TEMPLATE_DATA);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerBrowserDownload(blob, 'khung_mau_de_thi_oculide.csv');
}

export function downloadExamTemplateJson() {
  const jsonText = JSON.stringify(SAMPLE_TEMPLATE_DATA, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8;' });
  triggerBrowserDownload(blob, 'khung_mau_de_thi_oculide.json');
}

function makeDocxParagraph(text: string, bold = false): string {
  const lines = String(text ?? '').split('\n');
  const runs = lines
    .map((line, idx) => {
      const br = idx > 0 ? '<w:br/>' : '';
      return `${br}<w:t xml:space="preserve">${escapeXml(line)}</w:t>`;
    })
    .join('');
  const rPr = bold ? '<w:rPr><w:b/></w:rPr>' : '';
  return `<w:p><w:r>${rPr}${runs}</w:r></w:p>`;
}

function makeDocxTable(headers: string[], rows: string[][]): string {
  const makeRow = (cells: string[], isHeader = false) => {
    const tcs = cells
      .map(
        (c) =>
          `<w:tc><w:tcPr><w:tcW w:w="2200" w:type="dxa"/></w:tcPr>${makeDocxParagraph(c, isHeader)}</w:tc>`
      )
      .join('');
    return `<w:tr>${tcs}</w:tr>`;
  };
  return (
    '<w:tbl>' +
    '<w:tblPr><w:tblBorders>' +
    '<w:top w:val="single" w:sz="4" w:space="0" w:color="999999"/>' +
    '<w:left w:val="single" w:sz="4" w:space="0" w:color="999999"/>' +
    '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="999999"/>' +
    '<w:right w:val="single" w:sz="4" w:space="0" w:color="999999"/>' +
    '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/>' +
    '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/>' +
    '</w:tblBorders></w:tblPr>' +
    makeRow(headers, true) +
    rows.map((r) => makeRow(r, false)).join('') +
    '</w:tbl>'
  );
}

export function buildExamTemplateDocxBytes(tpl: ParsedExamTemplatePayload = SAMPLE_TEMPLATE_DATA): Uint8Array {
  const bodyParts: string[] = [
    makeDocxParagraph('KHUNG MẪU ĐỀ THI CHUẨN HỆ THỐNG OCULIDE', true),
    makeDocxParagraph(`Mã đề: ${tpl.code || 'DE_MAU_01'}`),
    makeDocxParagraph(`Tên đề: ${tpl.title}`),
    makeDocxParagraph(`Loại đề: ${tpl.type}`),
    makeDocxParagraph(`Thời lượng (phút): ${tpl.duration_minutes}`),
    makeDocxParagraph(`Ngôn ngữ: ${tpl.language}`),
    makeDocxParagraph(`Mô tả: ${tpl.description}`),
    makeDocxParagraph(''),
  ];

  tpl.questions.forEach((q, idx) => {
    bodyParts.push(makeDocxParagraph(`=== CÂU ${idx + 1} ===`, true));
    bodyParts.push(makeDocxParagraph(`Tiêu đề: ${q.title}`));
    bodyParts.push(makeDocxParagraph(`Độ khó: ${q.difficulty}`));
    bodyParts.push(makeDocxParagraph(`Điểm tối đa: ${q.max_points}`));
    bodyParts.push(makeDocxParagraph(`Ngôn ngữ: ${q.programming_language}`));
    bodyParts.push(makeDocxParagraph(`Đề bài: ${q.description}`));
    bodyParts.push(
      makeDocxTable(
        ['Input', 'Expected Output', 'Ẩn (0/1)', 'Điểm'],
        q.test_cases.map((tc) => [
          tc.input_data,
          tc.expected_output,
          tc.is_hidden ? '1' : '0',
          String(tc.points),
        ])
      )
    );
    bodyParts.push(makeDocxParagraph(''));
  });

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';

  const relsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  const docRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${bodyParts.join('')}<w:sectPr/></w:body>` +
    '</w:document>';

  return createZipArchive([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: relsXml },
    { name: 'word/_rels/document.xml.rels', content: docRelsXml },
    { name: 'word/document.xml', content: documentXml },
  ]);
}

export function downloadExamTemplateDocx() {
  const bytes = buildExamTemplateDocxBytes(SAMPLE_TEMPLATE_DATA);
  const blob = new Blob([new Uint8Array(bytes)], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  triggerBrowserDownload(blob, 'khung_mau_de_thi_oculide.docx');
}

// ─── NORMALIZATION & VALIDATION ───────────────────────────────────────────────

function normalizeType(raw?: string): TemplateTypeValue {
  const s = (raw || '').trim().toLowerCase();
  if (s === 'final' || s === 'final_exam' || s.includes('cuối')) return 'final';
  if (s === 'midterm' || s === 'midterm_exam' || s.includes('giữa')) return 'midterm';
  if (s === 'exam' || s.includes('thi')) return 'exam';
  return 'lab';
}

function normalizeDifficulty(raw?: string): 'Dễ' | 'Trung bình' | 'Khó' {
  const s = (raw || '').trim().toLowerCase();
  if (s === 'dễ' || s === 'de' || s === 'easy') return 'Dễ';
  if (s === 'khó' || s === 'kho' || s === 'hard') return 'Khó';
  return 'Trung bình';
}

function parseBoolFlag(raw: any): boolean {
  if (typeof raw === 'boolean') return raw;
  const s = String(raw ?? '').trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes' || s === 'có' || s === 'co' || s === 'ẩn' || s === 'an';
}

function parsePositiveNum(raw: any, fallback: number): number {
  const num = Number(String(raw ?? '').replace(',', '.').trim());
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

function categoryFromType(t: TemplateTypeValue): string {
  if (t === 'final') return 'Thi kết thúc học phần';
  if (t === 'midterm') return 'Kiểm tra giữa kỳ';
  if (t === 'exam') return 'Kiểm tra / Thi';
  return 'Thực hành Lab';
}

function validateAndFinalizeTemplate(
  tpl: ParsedExamTemplatePayload,
  errors: string[],
  warnings: string[]
): ParsedExamTemplatePayload | null {
  if (!tpl.title.trim()) {
    errors.push('Thiếu tên bộ đề thi (TenDe / title).');
  }
  if (!Number.isFinite(tpl.duration_minutes) || tpl.duration_minutes < 5 || tpl.duration_minutes > 600) {
    warnings.push('Thời lượng nằm ngoài khoảng 5–600 phút; hệ thống tự điều chỉnh về 90 phút.');
    tpl.duration_minutes = 90;
  }
  if (tpl.questions.length === 0) {
    errors.push('Không tìm thấy câu hỏi nào trong tệp tải lên.');
  }

  let totalPoints = 0;
  tpl.questions.forEach((q, idx) => {
    if (!q.title.trim()) {
      errors.push(`Câu ${idx + 1}: Thiếu tiêu đề câu hỏi.`);
    }
    if (q.test_cases.length === 0) {
      errors.push(`Câu ${idx + 1} (${q.title || 'Không tên'}): Cần ít nhất 1 test case.`);
    }
    const firstPublic = q.test_cases.find((tc) => !tc.is_hidden) || q.test_cases[0];
    if (firstPublic) {
      q.sample_input = q.sample_input || firstPublic.input_data;
      q.sample_output = q.sample_output || firstPublic.expected_output;
    }
    totalPoints += Number(q.max_points || 0);
  });

  if (Math.round(totalPoints * 100) / 100 > 10.0) {
    errors.push(`Tổng điểm các câu hỏi (${totalPoints.toFixed(2)}) vượt quá giới hạn tối đa 10 điểm.`);
  }

  return errors.length === 0 ? tpl : null;
}

// ─── PARSE CSV (HỖ TRỢ XUỐNG DÒNG TRONG NGOẶC KÉP) ───────────────────────────

export function parseCsvRowsMultiline(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  // Tự động nhận diện dấu phân cách (, ; hoặc tab) trên dòng đầu tiên ngoài ngoặc kép (hỗ trợ Excel locale Việt/Âu)
  let commaCount = 0;
  let semiCount = 0;
  let tabCount = 0;
  let scanQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (scanQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        i++;
      } else if (ch === '"') {
        scanQuotes = false;
      }
    } else if (ch === '"') {
      scanQuotes = true;
    } else if (ch === '\n' || ch === '\r') {
      break;
    } else if (ch === ',') {
      commaCount++;
    } else if (ch === ';') {
      semiCount++;
    } else if (ch === '\t') {
      tabCount++;
    }
  }
  const delimiter =
    semiCount > 0 && commaCount === 0
      ? ';'
      : tabCount > 0 && commaCount === 0 && semiCount === 0
      ? '\t'
      : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' && clean[i + 1] === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

function parseTabularTemplateRows(rows: string[][], errors: string[], warnings: string[]): ParsedExamTemplatePayload | null {
  if (rows.length < 2) {
    errors.push('Tệp bảng tính phải có dòng tiêu đề và ít nhất 1 dòng dữ liệu.');
    return null;
  }

  const normHeader = (s: string) => s.toLowerCase().replace(/[\s_]+/g, '');
  const headers = rows[0].map(normHeader);
  const idx = (candidates: string[]) => headers.findIndex((h) => candidates.includes(h));

  const cCode = idx(['made', 'code', 'templatecode']);
  const cTitle = idx(['tende', 'title', 'tenbode']);
  const cType = idx(['loaide', 'type', 'templatetype']);
  const cDur = idx(['thoiluongphut', 'thoiluong', 'duration', 'durationminutes']);
  const cLang = idx(['ngonngu', 'language', 'programminglanguage']);
  const cQOrd = idx(['sttcau', 'cau', 'questionorder', 'stt']);
  const cQTitle = idx(['tieudecau', 'tencau', 'questiontitle']);
  const cQDiff = idx(['dokho', 'difficulty']);
  const cQPts = idx(['diemtoida', 'maxpoints', 'diemcau']);
  const cQDesc = idx(['motadebai', 'mota', 'debai', 'description']);
  const cIn = idx(['testinput', 'input', 'inputdata']);
  const cOut = idx(['testoutput', 'expectedoutput', 'output']);
  const cHidden = idx(['latestan', 'ishidden', 'hidden', 'an']);
  const cTcPts = idx(['diemtest', 'testpoints', 'points']);

  if (cQTitle === -1 || cIn === -1 || cOut === -1) {
    errors.push('Thiếu cột bắt buộc theo khung mẫu: TieuDeCau, TestInput, TestOutput.');
    return null;
  }

  let tplCode = '';
  let tplTitle = '';
  let tplType: TemplateTypeValue = 'lab';
  let tplDur = 90;
  let tplLang = 'C++ / Python';

  const qMap = new Map<string, ImportedQuestion>();
  let currentGroupKey = '1';

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((c) => !c.trim())) continue;

    if (cCode >= 0 && row[cCode] && !tplCode) tplCode = row[cCode].trim();
    if (cTitle >= 0 && row[cTitle] && !tplTitle) tplTitle = row[cTitle].trim();
    if (cType >= 0 && row[cType]) tplType = normalizeType(row[cType]);
    if (cDur >= 0 && row[cDur]) tplDur = parsePositiveNum(row[cDur], 90);
    if (cLang >= 0 && row[cLang]) tplLang = row[cLang].trim();

    const ordVal = cQOrd >= 0 ? (row[cQOrd] || '').trim() : '';
    const qTitleVal = (row[cQTitle] || '').trim();
    if (ordVal) {
      currentGroupKey = ordVal;
    } else if (qTitleVal) {
      currentGroupKey = `title:${qTitleVal}`;
    }

    let q = qMap.get(currentGroupKey);
    if (!q) {
      q = {
        title: qTitleVal,
        difficulty: normalizeDifficulty(cQDiff >= 0 ? row[cQDiff] : ''),
        description: cQDesc >= 0 ? (row[cQDesc] || '').trim() : '',
        sample_input: '',
        sample_output: '',
        programming_language: tplLang,
        max_points: parsePositiveNum(cQPts >= 0 ? row[cQPts] : '', 5),
        test_cases: [],
      };
      qMap.set(currentGroupKey, q);
    } else {
      if (!q.title && qTitleVal) q.title = qTitleVal;
      if (!q.description && cQDesc >= 0 && row[cQDesc]) q.description = row[cQDesc].trim();
    }

    const inVal = row[cIn] ?? '';
    const outVal = row[cOut] ?? '';
    if (inVal !== '' || outVal !== '') {
      q.test_cases.push({
        input_data: inVal,
        expected_output: outVal,
        is_hidden: cHidden >= 0 ? parseBoolFlag(row[cHidden]) : false,
        points: parsePositiveNum(cTcPts >= 0 ? row[cTcPts] : '', 1),
      });
    }
  }

  const questions = Array.from(qMap.values());
  if (!tplTitle && questions.length > 0) {
    tplTitle = `Bộ đề tải lên (${questions.length} câu)`;
    warnings.push('Không thấy TenDe ở dòng đầu, hệ thống tự đặt tên bộ đề mặc định.');
  }

  const payload: ParsedExamTemplatePayload = {
    code: tplCode || undefined,
    title: tplTitle,
    type: tplType,
    category: categoryFromType(tplType),
    language: tplLang,
    duration_minutes: Math.round(tplDur),
    description: '',
    questions,
  };
  return validateAndFinalizeTemplate(payload, errors, warnings);
}

// ─── PARSE JSON ───────────────────────────────────────────────────────────────

function parseJsonTemplateText(text: string, errors: string[], warnings: string[]): ParsedExamTemplatePayload | null {
  let obj: any;
  try {
    obj = JSON.parse(text);
  } catch {
    errors.push('Tệp JSON không hợp lệ (lỗi cú pháp JSON).');
    return null;
  }

  if (!obj || typeof obj !== 'object') {
    errors.push('Nội dung JSON phải là một đối tượng bộ đề thi.');
    return null;
  }

  const tplType = normalizeType(obj.type || obj.template_type);
  const tplLang = String(obj.language || 'C++ / Python').trim();
  const rawQuestions = Array.isArray(obj.questions) ? obj.questions : [];
  const questions: ImportedQuestion[] = rawQuestions.map((q: any) => {
    const rawTcs = Array.isArray(q.test_cases || q.testCases) ? (q.test_cases || q.testCases) : [];
    const test_cases: ImportedTestCase[] = rawTcs.map((tc: any) => ({
      input_data: String(tc.input_data ?? tc.inputData ?? tc.input ?? ''),
      expected_output: String(tc.expected_output ?? tc.expectedOutput ?? ''),
      is_hidden: parseBoolFlag(tc.is_hidden ?? tc.isHidden ?? false),
      points: parsePositiveNum(tc.points, 1),
    }));
    return {
      title: String(q.title || '').trim(),
      difficulty: normalizeDifficulty(q.difficulty),
      description: String(q.description || q.content || '').trim(),
      sample_input: String(q.sample_input ?? q.sampleInput ?? ''),
      sample_output: String(q.sample_output ?? q.sampleOutput ?? ''),
      programming_language: String(q.programming_language ?? q.language ?? tplLang),
      max_points: parsePositiveNum(q.max_points ?? q.maxPoints, 5),
      test_cases,
    };
  });

  const payload: ParsedExamTemplatePayload = {
    code: obj.code ? String(obj.code).trim() : undefined,
    title: String(obj.title || '').trim(),
    type: tplType,
    category: String(obj.category || categoryFromType(tplType)),
    language: tplLang,
    duration_minutes: Math.round(parsePositiveNum(obj.duration_minutes ?? obj.durationMinutes, 90)),
    description: String(obj.description || '').trim(),
    questions,
  };
  return validateAndFinalizeTemplate(payload, errors, warnings);
}

// ─── PARSE DOCX ───────────────────────────────────────────────────────────────

function extractDocxParagraphText(pEl: Element): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const name = el.localName || el.tagName.split(':').pop();
    if (name === 't') {
      parts.push(el.textContent || '');
    } else if (name === 'br' || name === 'cr') {
      parts.push('\n');
    } else if (name === 'tab') {
      parts.push('\t');
    } else {
      Array.from(el.childNodes).forEach(walk);
    }
  };
  Array.from(pEl.childNodes).forEach(walk);
  return parts.join('');
}

async function parseDocxTemplateBuffer(
  buffer: ArrayBuffer,
  errors: string[],
  warnings: string[]
): Promise<ParsedExamTemplatePayload | null> {
  const docXml = await readZipEntryText(buffer, 'word/document.xml');
  if (!docXml) {
    errors.push('Không đọc được nội dung word/document.xml trong tệp Word (.docx).');
    return null;
  }

  const doc = new DOMParser().parseFromString(docXml, 'application/xml');
  const body = doc.getElementsByTagNameNS('*', 'body')[0] || doc.getElementsByTagName('w:body')[0];
  if (!body) {
    errors.push('Tệp Word không có phần thân tài liệu hợp lệ.');
    return null;
  }

  let tplCode = '';
  let tplTitle = '';
  let tplType: TemplateTypeValue = 'lab';
  let tplDur = 90;
  let tplLang = 'C++ / Python';
  let tplDesc = '';

  const questions: ImportedQuestion[] = [];
  let currentQ: ImportedQuestion | null = null;
  let readingDesc = false;

  const children = Array.from(body.children);
  for (const child of children) {
    const tag = child.localName || child.tagName.split(':').pop();
    if (tag === 'p') {
      const line = extractDocxParagraphText(child).trim();
      if (!line) continue;

      if (/^===\s*CÂU\s*\d+/i.test(line) || /^CÂU\s+\d+\s*:/i.test(line)) {
        readingDesc = false;
        currentQ = {
          title: '',
          difficulty: 'Trung bình',
          description: '',
          sample_input: '',
          sample_output: '',
          programming_language: tplLang,
          max_points: 5,
          test_cases: [],
        };
        questions.push(currentQ);
        continue;
      }

      if (!currentQ) {
        const mCode = line.match(/^Mã\s*đề\s*:\s*(.+)$/i);
        const mTitle = line.match(/^Tên\s*đề\s*:\s*(.+)$/i);
        const mType = line.match(/^Loại\s*đề\s*:\s*(.+)$/i);
        const mDur = line.match(/^Thời\s*lượng(?:\s*\(phút\))?\s*:\s*(\d+)/i);
        const mLang = line.match(/^Ngôn\s*ngữ\s*:\s*(.+)$/i);
        const mDesc = line.match(/^Mô\s*tả\s*:\s*(.*)$/i);
        if (mCode) tplCode = mCode[1].trim();
        else if (mTitle) tplTitle = mTitle[1].trim();
        else if (mType) tplType = normalizeType(mType[1]);
        else if (mDur) tplDur = parsePositiveNum(mDur[1], 90);
        else if (mLang) tplLang = mLang[1].trim();
        else if (mDesc) tplDesc = mDesc[1].trim();
      } else {
        const mTitle = line.match(/^Tiêu\s*đề\s*:\s*(.+)$/i);
        const mDiff = line.match(/^Độ\s*khó\s*:\s*(.+)$/i);
        const mPts = line.match(/^Điểm\s*(?:tối\s*đa)?\s*:\s*([\d.,]+)/i);
        const mLang = line.match(/^Ngôn\s*ngữ\s*:\s*(.+)$/i);
        const mDesc = line.match(/^(?:Đề\s*bài|Mô\s*tả)\s*:\s*(.*)$/i);
        if (mTitle) {
          readingDesc = false;
          currentQ.title = mTitle[1].trim();
        } else if (mDiff) {
          readingDesc = false;
          currentQ.difficulty = normalizeDifficulty(mDiff[1]);
        } else if (mPts) {
          readingDesc = false;
          currentQ.max_points = parsePositiveNum(mPts[1], 5);
        } else if (mLang) {
          readingDesc = false;
          currentQ.programming_language = mLang[1].trim();
        } else if (mDesc) {
          readingDesc = true;
          currentQ.description = mDesc[1].trim();
        } else if (readingDesc) {
          currentQ.description = currentQ.description
            ? `${currentQ.description}\n${line}`
            : line;
        }
      }
    } else if (tag === 'tbl' && currentQ) {
      readingDesc = false;
      const trs = Array.from(child.children).filter(
        (el) => (el.localName || el.tagName.split(':').pop()) === 'tr'
      );
      trs.forEach((tr, rIdx) => {
        const tcs = Array.from(tr.children).filter(
          (el) => (el.localName || el.tagName.split(':').pop()) === 'tc'
        );
        const cellTexts = tcs.map((tc) => {
          const ps = Array.from(tc.children).filter(
            (el) => (el.localName || el.tagName.split(':').pop()) === 'p'
          );
          return ps.map(extractDocxParagraphText).join('\n').trim();
        });
        if (rIdx === 0 && cellTexts[0]?.toLowerCase().includes('input')) {
          return; // Bỏ qua dòng tiêu đề bảng
        }
        if (cellTexts.length >= 2 && (cellTexts[0] !== '' || cellTexts[1] !== '')) {
          currentQ!.test_cases.push({
            input_data: cellTexts[0] ?? '',
            expected_output: cellTexts[1] ?? '',
            is_hidden: parseBoolFlag(cellTexts[2] ?? '0'),
            points: parsePositiveNum(cellTexts[3], 1),
          });
        }
      });
    }
  }

  const payload: ParsedExamTemplatePayload = {
    code: tplCode || undefined,
    title: tplTitle,
    type: tplType,
    category: categoryFromType(tplType),
    language: tplLang,
    duration_minutes: Math.round(tplDur),
    description: tplDesc,
    questions,
  };
  return validateAndFinalizeTemplate(payload, errors, warnings);
}

// ─── ENTRY POINT PARSE FILE ───────────────────────────────────────────────────

export async function parseExamTemplateFile(file: File): Promise<ExamTemplateParseResult> {
  const lower = file.name.toLowerCase();
  const errors: string[] = [];
  const warnings: string[] = [];

  if (file.size > 10 * 1024 * 1024) {
    return {
      file,
      format: 'xlsx',
      template: null,
      errors: ['Dung lượng tệp vượt quá 10MB.'],
      warnings: [],
    };
  }

  if (lower.endsWith('.json')) {
    const text = await file.text();
    const template = parseJsonTemplateText(text, errors, warnings);
    return { file, format: 'json', template, errors, warnings };
  }

  if (lower.endsWith('.csv')) {
    const text = await file.text();
    const rows = parseCsvRowsMultiline(text);
    const template = parseTabularTemplateRows(rows, errors, warnings);
    return { file, format: 'csv', template, errors, warnings };
  }

  if (lower.endsWith('.xlsx')) {
    try {
      const buf = await file.arrayBuffer();
      const rows = await extractRowsFromXlsxBuffer(buf);
      const template = parseTabularTemplateRows(rows, errors, warnings);
      return { file, format: 'xlsx', template, errors, warnings };
    } catch (err: any) {
      return {
        file,
        format: 'xlsx',
        template: null,
        errors: [err?.message || 'Không thể đọc tệp Excel (.xlsx).'],
        warnings,
      };
    }
  }

  if (lower.endsWith('.docx')) {
    try {
      const buf = await file.arrayBuffer();
      const template = await parseDocxTemplateBuffer(buf, errors, warnings);
      return { file, format: 'docx', template, errors, warnings };
    } catch (err: any) {
      return {
        file,
        format: 'docx',
        template: null,
        errors: [err?.message || 'Không thể đọc tệp Word (.docx).'],
        warnings,
      };
    }
  }

  return {
    file,
    format: 'xlsx',
    template: null,
    errors: ['Định dạng tệp chưa được hỗ trợ. Vui lòng chọn tệp .xlsx, .csv, .docx hoặc .json.'],
    warnings: [],
  };
}
