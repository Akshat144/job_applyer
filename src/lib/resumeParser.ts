import { StudentProfile } from '../types';

const SKILL_DICTIONARY = [
  'Python', 'C++', 'C', 'Java', 'JavaScript', 'TypeScript', 'Go', 'Rust', 'SQL',
  'React', 'Next.js', 'Node.js', 'Express', 'FastAPI', 'Flask', 'Django',
  'PyTorch', 'TensorFlow', 'Keras', 'Scikit-learn', 'Pandas', 'NumPy',
  'LangChain', 'Transformers', 'Hugging Face', 'OpenCV', 'NLP', 'LLMs', 'RAG',
  'Docker', 'Kubernetes', 'AWS', 'GCP', 'Azure', 'Linux', 'Git', 'Redis',
  'PostgreSQL', 'MongoDB', 'Firebase', 'GraphQL', 'REST', 'HTML', 'CSS', 'Tailwind',
  'MATLAB', 'R', 'CUDA', 'Spark', 'Kafka', 'Machine Learning', 'Deep Learning',
];

const BRANCH_PATTERNS: Array<[RegExp, string]> = [
  [/\b(computer science(?: and engineering| & engineering)?|cse|cs)\b/i, 'Computer Science & Engineering'],
  [/\b(artificial intelligence|ai\s*&\s*ds|data science|ai\/ml)\b/i, 'AI & Data Science'],
  [/\b(electronics and communication|ece)\b/i, 'Electronics & Communication'],
  [/\b(electrical engineering|eee|ee)\b/i, 'Electrical Engineering'],
  [/\b(information technology|it)\b/i, 'Information Technology'],
  [/\b(mechanical engineering|me)\b/i, 'Mechanical Engineering'],
  [/\b(mathematics and computing|mnc)\b/i, 'Mathematics & Computing'],
  [/\b(civil engineering)\b/i, 'Civil Engineering'],
  [/\b(chemical engineering)\b/i, 'Chemical Engineering'],
  [/\b(biotechnology|biotech)\b/i, 'Biotechnology'],
  [/\b(physics|engineering physics)\b/i, 'Engineering Physics'],
];

async function extractPdfTextClientSide(file: File): Promise<string> {
  const [pdfjsLib, workerMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const pageTexts: string[] = [];

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const lines: string[] = [];
    let lastY: number | null = null;
    let currentLine: string[] = [];

    for (const item of content.items) {
      if (!('str' in item)) continue;
      const text = item.str;
      if (!text) continue;
      const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        if (currentLine.length) lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());
        currentLine = [text];
      } else {
        currentLine.push(text);
      }
      if (y !== null) lastY = y;
    }
    if (currentLine.length) lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());
    pageTexts.push(lines.join('\n'));
  }

  return pageTexts.join('\n\n').trim();
}

async function extractDocxTextClientSide(file: File): Promise<string> {
  const mammothMod = await import('mammoth');
  const mammoth = mammothMod.default ?? mammothMod;
  const buffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer: buffer });
  return String(result.value || '').trim();
}

export function extractStudentFieldsLocally(
  text: string
): Partial<Omit<StudentProfile, 'resumeText' | 'resumeFileName' | 'updatedAt'>> {
  const fields: Partial<Omit<StudentProfile, 'resumeText' | 'resumeFileName' | 'updatedAt'>> = {};
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Full name (usually first short clean line)
  for (const line of lines.slice(0, 4)) {
    if (
      line.length >= 3 &&
      line.length <= 48 &&
      !line.includes('@') &&
      !/\d{4,}/.test(line) &&
      !/resume|curriculum|vitae|summary|profile|education/i.test(line) &&
      /^[A-Za-z][A-Za-z\s.'-]+$/.test(line)
    ) {
      fields.fullName = line;
      break;
    }
  }

  // Email
  const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if (emailMatch) fields.email = emailMatch[0];

  // Phone
  const phoneMatches = text.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,5}\)?[\s.-]?)?\d{3,5}[\s.-]?\d{4,5}/g) || [];
  for (const candidate of phoneMatches) {
    const digits = candidate.replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 13 && !/^20\d{2}/.test(digits)) {
      fields.phone = candidate.trim();
      break;
    }
  }

  // Links
  const githubMatch = text.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9_.-]+/i);
  if (githubMatch) {
    fields.githubUrl = githubMatch[0].startsWith('http')
      ? githubMatch[0]
      : `https://${githubMatch[0]}`;
  }

  const linkedinMatch = text.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9_.-]+/i);
  if (linkedinMatch) {
    fields.linkedinUrl = linkedinMatch[0].startsWith('http')
      ? linkedinMatch[0]
      : `https://${linkedinMatch[0]}`;
  }

  // Portfolio (exclude github/linkedin/email domains)
  const urlMatches = text.match(/https?:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?:\/[^\s),;]*)?/gi) || [];
  for (const u of urlMatches) {
    if (!/github\.com|linkedin\.com|mailto:|google\.com|leetcode\.com|codeforces\.com/i.test(u)) {
      fields.portfolioUrl = u.replace(/[.,;)]+$/, '');
      break;
    }
  }

  // College / Institute / University
  for (const line of lines) {
    if (
      /\b(IIT|IIIT|NIT|BITS|IISc|Indian Institute|National Institute|Institute of Technology|University|College|School of Engineering)\b/i.test(
        line
      ) &&
      line.length <= 120
    ) {
      fields.college = line.replace(/\s*\|\s*.*$/, '').replace(/\s*[-–]\s*\d{4}.*$/, '').trim();
      break;
    }
  }

  // Branch / Major
  const eduWindow = text.slice(0, 3500);
  for (const [regex, label] of BRANCH_PATTERNS) {
    if (regex.test(eduWindow)) {
      fields.branch = label;
      break;
    }
  }

  // Graduation year
  const gradMatch =
    text.match(/(?:class of|expected|graduat(?:ion|ing)?|batch)[^\d]{0,16}(202[4-9]|203[0-2])/i) ||
    text.match(/(?:202[0-6])\s*[-–to]+\s*(202[5-9]|203[0-2])/i);
  if (gradMatch) {
    fields.graduationYear = gradMatch[1];
  } else {
    const years = (eduWindow.match(/\b(202[5-9]|203[0-2])\b/g) || []).sort();
    if (years.length > 0) fields.graduationYear = years[years.length - 1];
  }

  // CGPA / GPA
  const cgpaMatch = text.match(/\b(?:CGPA|GPA|CPI|SPI)[:\s]+(\d(?:\.\d{1,2})?(?:\s*\/\s*(?:10(?:\.0)?|4(?:\.0)?))?)/i);
  if (cgpaMatch) {
    fields.cgpa = cgpaMatch[1].trim();
  }

  // Skills extraction from dictionary + SKILLS line
  const foundSkills: string[] = [];
  const lower = text.toLowerCase();
  for (const skill of SKILL_DICTIONARY) {
    const escaped = skill.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
    if (regex.test(lower)) {
      foundSkills.push(skill);
    }
  }
  if (foundSkills.length > 0) {
    fields.skills = Array.from(new Set(foundSkills)).slice(0, 20).join(', ');
  }

  return fields;
}

export async function parseResumeFileLocally(file: File): Promise<{
  text: string;
  extracted: Partial<Omit<StudentProfile, 'resumeText' | 'resumeFileName' | 'updatedAt'>>;
}> {
  const name = file.name.toLowerCase();
  let text = '';

  if (name.endsWith('.pdf') || file.type === 'application/pdf') {
    text = await extractPdfTextClientSide(file);
  } else if (
    name.endsWith('.docx') ||
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    text = await extractDocxTextClientSide(file);
  } else if (
    name.endsWith('.txt') ||
    name.endsWith('.md') ||
    file.type.startsWith('text/')
  ) {
    text = (await file.text()).trim();
  } else if (name.endsWith('.doc')) {
    throw new Error('Legacy binary .doc files cannot be parsed in-browser. Export as .pdf or .docx and re-upload.');
  } else {
    throw new Error('Unsupported format. Upload a .pdf, .docx, .txt, or .md resume.');
  }

  if (!text) {
    throw new Error('No readable text found in this file. Try a text-based PDF or DOCX.');
  }

  const cleanText = text.slice(0, 35000);
  return {
    text: cleanText,
    extracted: extractStudentFieldsLocally(cleanText),
  };
}
