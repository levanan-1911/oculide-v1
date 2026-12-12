import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from '@/middleware';
import { isValidPublicIp, getClientPublicIp } from '@/utils/ipResolver';
import {
  generateSecureRandomPassword,
  getOrGenerateStoredPassword,
  saveStoredPassword,
} from '@/utils/passwordGenerator';
import { exportStyledExcel } from '@/utils/excelExporter';
import { extractRowsFromXlsxBuffer, parseStudentFile } from '@/app/admin/classes/excelParser';
import { readInstructorProfileIdentity, getInstructorInitials } from '@/utils/instructorProfile';
import { fetchWithAuth } from '@/services/apiClient';

function makeBase64Url(obj: object): string {
  return Buffer.from(JSON.stringify(obj), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function makeFakeJwt(payload: object): string {
  const header = makeBase64Url({ alg: 'HS256', typ: 'JWT' });
  const body = makeBase64Url(payload);
  return `${header}.${body}.dummy_sig`;
}

describe('Next.js Middleware JWT & RBAC Guard', () => {
  beforeEach(() => {
    delete process.env.JWT_SECRET_KEY;
  });

  it('redirects unauthenticated requests on protected routes to /login with redirect query', async () => {
    const req = new NextRequest('http://localhost:3000/admin/users?tab=active');
    const res = await middleware(req);
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/login');
    expect(res.headers.get('location')).toContain('redirect=%2Fadmin%2Fusers');
  });

  it('decodes unpadded Base64URL JWT and redirects /login to role dashboard', async () => {
    const token = makeFakeJwt({
      sub: '2',
      role: 'instructor',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    const req = new NextRequest('http://localhost:3000/login', {
      headers: { cookie: `oculide_token=${token}` },
    });
    const res = await middleware(req);
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://localhost:3000/instructor/dashboard');
  });

  it('rejects expired JWT and refresh token used as access token', async () => {
    const expired = makeFakeJwt({ sub: '1', role: 'admin', exp: Math.floor(Date.now() / 1000) - 5 });
    const reqExpired = new NextRequest('http://localhost:3000/admin/dashboard', {
      headers: { cookie: `oculide_token=${expired}` },
    });
    const resExpired = await middleware(reqExpired);
    expect(resExpired.status).toBe(307);
    expect(resExpired.headers.get('location')).toContain('/login');

    const refresh = makeFakeJwt({
      sub: '1',
      role: 'admin',
      token_type: 'refresh',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    const reqRefresh = new NextRequest('http://localhost:3000/admin/dashboard', {
      headers: { cookie: `oculide_token=${refresh}` },
    });
    const resRefresh = await middleware(reqRefresh);
    expect(resRefresh.status).toBe(307);
    expect(resRefresh.headers.get('location')).toContain('/login');
  });

  it('blocks student from /admin/* and /instructor/* and allows authorized access', async () => {
    const stuToken = makeFakeJwt({
      sub: '3',
      role: 'student',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    const resAdmin = await middleware(
      new NextRequest('http://localhost:3000/admin/users', {
        headers: { cookie: `oculide_token=${stuToken}` },
      })
    );
    expect(resAdmin.headers.get('location')).toBe('http://localhost:3000/student/dashboard');

    const resOk = await middleware(
      new NextRequest('http://localhost:3000/student/exams', {
        headers: { cookie: `oculide_token=${stuToken}` },
      })
    );
    expect(resOk.status).toBe(200);
  });
});

describe('ipResolver, passwordGenerator, instructorProfile & apiClient Errors', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('isValidPublicIp rejects loopback/null/empty and accepts public IPv4', () => {
    expect(isValidPublicIp('')).toBe(false);
    expect(isValidPublicIp(null)).toBe(false);
    expect(isValidPublicIp('127.0.0.1')).toBe(false);
    expect(isValidPublicIp('::1')).toBe(false);
    expect(isValidPublicIp('localhost')).toBe(false);
    expect(isValidPublicIp('0.0.0.0')).toBe(false);
    expect(isValidPublicIp('171.254.141.37')).toBe(true);
  });

  it('getClientPublicIp falls back to /api/v1/auth/my-ip when ipify fails', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ip: '113.160.22.10' }), { status: 200 })
      );

    const ip = await getClientPublicIp();
    expect(ip).toBe('113.160.22.10');
    expect(sessionStorage.getItem('oculide_client_public_ip')).toBe('113.160.22.10');
  });

  it('generateSecureRandomPassword guarantees all 4 character classes and replaces legacy passwords', () => {
    for (const len of [4, 10, 32]) {
      const pwd = generateSecureRandomPassword(len);
      expect(pwd).toHaveLength(len);
      expect(pwd).toMatch(/[A-Z]/);
      expect(pwd).toMatch(/[a-z]/);
      expect(pwd).toMatch(/[0-9]/);
      expect(pwd).toMatch(/[!@#$%&*]/);
    }

    saveStoredPassword('sv001', 'admin123');
    const replaced = getOrGenerateStoredPassword('sv001', 12);
    expect(replaced).not.toBe('admin123');
    expect(replaced).toHaveLength(12);
    expect(localStorage.getItem('oculide_initial_passwords')).toBeNull();
  });

  it('readInstructorProfileIdentity reads full_name, prioritizes it over name, falls back safely, and extracts initials', () => {
    localStorage.setItem(
      'oculide_user',
      JSON.stringify({ full_name: 'Lê Văn An', email: 'lean80469@gmail.com', username: 'lean80469' })
    );
    expect(readInstructorProfileIdentity()).toEqual({
      name: 'Lê Văn An',
      email: 'lean80469@gmail.com',
    });

    localStorage.setItem(
      'oculide_user',
      JSON.stringify({ full_name: 'Lê Văn An', name: 'Tên Cũ', email: 'lean80469@gmail.com' })
    );
    expect(readInstructorProfileIdentity().name).toBe('Lê Văn An');

    localStorage.setItem('oculide_user', JSON.stringify({ name: 'Nguyễn Thị Bình', email: 'binh@school.edu.vn' }));
    expect(readInstructorProfileIdentity()).toEqual({
      name: 'Nguyễn Thị Bình',
      email: 'binh@school.edu.vn',
    });

    localStorage.setItem('oculide_user', '{broken_json');
    const fallback = readInstructorProfileIdentity();
    expect(fallback.name).toBe('Giảng viên');
    expect(fallback.name.length).toBeGreaterThan(0);
    expect(getInstructorInitials('Huỳnh Trần Ngọc Trang')).toBe('NT');
    expect(getInstructorInitials('')).toBe('GV');
  });

  it('fetchWithAuth parses FastAPI array 422 details and clears auth on terminal 401', async () => {
    localStorage.setItem('oculide_token', 'bad-tok');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: [{ msg: 'Field required' }, { msg: 'Invalid type' }] }), {
        status: 422,
      })
    );
    await expect(fetchWithAuth('/api/v1/rooms')).rejects.toThrow('Field required, Invalid type');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: 'Token invalid' }), { status: 401 })
    );
    await expect(fetchWithAuth('/api/v1/rooms')).rejects.toThrow('Token invalid');
    expect(localStorage.getItem('oculide_token')).toBeNull();
  });
});

describe('excelExporter Formula Injection Prevention & excelParser Validation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('exportStyledExcel neutralizes CSV/Excel formula injection and escapes XML characters', async () => {
    let capturedParts: BlobPart[] = [];
    const OrigBlob = globalThis.Blob;
    vi.stubGlobal(
      'Blob',
      class MockBlob extends OrigBlob {
        constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
          super(parts, options);
          capturedParts = parts || [];
        }
      }
    );
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue('blob:mock-url'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    exportStyledExcel({
      title: 'Báo cáo <Test>',
      filename: 'report.xls',
      columns: ['Họ tên', 'Điểm', 'Trạng thái'],
      data: [['=CMD|"/C calc"!A0', 10, 'Đạt & Hoàn tất']],
    });

    expect(clickSpy).toHaveBeenCalledTimes(1);
    const xmlText = capturedParts.map((p) => String(p)).join('');
    expect(xmlText).toContain('&apos;=CMD|&quot;/C calc&quot;!A0');
    expect(xmlText).toContain('Đạt &amp; Hoàn tất');
    expect(xmlText).toContain('Báo cáo &lt;Test&gt;');
    vi.unstubAllGlobals();
  });

  it('extractRowsFromXlsxBuffer rejects corrupted buffer without ZIP EOCD signature', async () => {
    const corrupted = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
    await expect(extractRowsFromXlsxBuffer(corrupted)).rejects.toThrow(/Không tìm thấy cấu trúc ZIP/);
  });

  it('parseStudentFile extracts class metadata and skips malformed rows from CSV', async () => {
    const csvContent = [
      'LỚP: CMU-CS 316 AIS - MÔN: Fundamentals of Computing 2 - SỐ TC: 3 - SĨ SỐ: 45',
      'MSSV,Họ và tên,Email',
      '29211159451,Lê Văn An,an.le@dtu.edu.vn',
      ',,',
      '29211162119,Nguyễn Đình Lộc,invalid-email',
    ].join('\n');
    const bytes = new TextEncoder().encode(csvContent);
    const file = new File([bytes], 'students.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'arrayBuffer', {
      configurable: true,
      value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    });
    const result = await parseStudentFile(file);

    expect(result.errorMessage).toBeUndefined();
    expect(result.metadata?.classCode).toBe('CMU-CS 316 AIS');
    expect(result.metadata?.credits).toBe(3);
    expect(result.parsedStudents.length).toBeGreaterThanOrEqual(1);
    expect(result.parsedStudents[0].id).toBe('29211159451');
  });

  it('parseStudentFile parses DTU HTML .xls export with underscore headers (301810IS-CS211A.xls)', async () => {
    const xlsPath = path.resolve(process.cwd(), '../docs/test_data/301810IS-CS211A.xls');
    const bytes = fs.readFileSync(xlsPath);
    const file = new File([bytes], '301810IS-CS211A.xls', { type: 'application/vnd.ms-excel' });
    Object.defineProperty(file, 'arrayBuffer', {
      configurable: true,
      value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    });

    const result = await parseStudentFile(file);

    expect(result.errorMessage).toBeUndefined();
    expect(result.warnings).toHaveLength(0);
    expect(result.metadata?.classCode).toBe('IS-CS 211 A');
    expect(result.metadata?.courseCode).toBe('IS-CS 211');
    expect(result.metadata?.classSection).toBe('A');
    expect(result.parsedStudents).toHaveLength(25);
    expect(
      result.parsedStudents.every(
        (s) => s.id.length > 0 && s.name.length > 0 && s.email.endsWith('@dtu.edu.vn') && s.missingFields.length === 0
      )
    ).toBe(true);
    expect(result.parsedStudents[0]).toMatchObject({
      id: '31211154600',
      name: 'Nguyễn Nguyên Hoài Bão',
      email: 'nguyennhoaibao@dtu.edu.vn',
    });
    expect(result.parsedStudents[24]).toMatchObject({
      id: '31219349511',
      name: 'Nguyễn Tấn Vũ',
      email: 'nguyentanvu6@dtu.edu.vn',
    });
  });

  it('parseStudentFile parses UTF-8 BOM CSV matching sample template (301810IS-CS211A.csv)', async () => {
    const csvPath = path.resolve(process.cwd(), '../docs/test_data/301810IS-CS211A.csv');
    const bytes = fs.readFileSync(csvPath);
    const file = new File([bytes], '301810IS-CS211A.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'arrayBuffer', {
      configurable: true,
      value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    });

    const result = await parseStudentFile(file);

    expect(result.errorMessage).toBeUndefined();
    expect(result.warnings).toHaveLength(0);
    expect(result.parsedStudents).toHaveLength(25);
    expect(
      result.parsedStudents.every(
        (s) => s.id.length > 0 && s.name.length > 0 && s.email.endsWith('@dtu.edu.vn') && s.missingFields.length === 0
      )
    ).toBe(true);
    expect(result.parsedStudents[0]).toMatchObject({
      id: '31211154600',
      name: 'Nguyễn Nguyên Hoài Bão',
      email: 'nguyennhoaibao@dtu.edu.vn',
    });
    expect(result.parsedStudents[24]).toMatchObject({
      id: '31219349511',
      name: 'Nguyễn Tấn Vũ',
      email: 'nguyentanvu6@dtu.edu.vn',
    });
  });
});
