import JSZip from 'jszip';
import { NeedsActionRow, StudentProfile } from '../types';

export interface AutofillPacket {
  format: 'APPLYDESK_AUTOFILL_V2';
  company: string;
  role: string;
  profile: {
    fullName: string;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    college: string;
    branch: string;
    graduationYear: string;
    cgpa: string;
    skills: string;
    location: string;
    linkedinUrl: string;
    githubUrl: string;
    portfolioUrl: string;
    workAuthorization: string;
  };
  coverNote: string;
}

export function splitFullName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: '' };
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

export function buildStudentAutofillPacket(
  profile: StudentProfile,
  job: Pick<NeedsActionRow, 'company' | 'role' | 'tailoredNote'>
): AutofillPacket {
  const fullName = (profile.fullName || '').trim();
  const { firstName, lastName } = splitFullName(fullName);

  return {
    format: 'APPLYDESK_AUTOFILL_V2',
    company: job.company || '',
    role: job.role || '',
    profile: {
      fullName,
      firstName,
      lastName,
      email: (profile.email || '').trim(),
      phone: (profile.phone || '').trim(),
      college: (profile.college || '').trim(),
      branch: (profile.branch || '').trim(),
      graduationYear: (profile.graduationYear || '').trim(),
      cgpa: (profile.cgpa || '').trim(),
      skills: (profile.skills || '').trim(),
      location: (profile.location || '').trim(),
      linkedinUrl: (profile.linkedinUrl || '').trim(),
      githubUrl: (profile.githubUrl || '').trim(),
      portfolioUrl: (profile.portfolioUrl || '').trim(),
      workAuthorization: (profile.workAuthorization || '').trim(),
    },
    coverNote: (job.tailoredNote || '').trim(),
  };
}

const MANIFEST_JSON = JSON.stringify(
  {
    manifest_version: 3,
    name: 'ApplyDesk Autofill',
    version: '2.0.0',
    description:
      'One-click student & job form filler for ApplyDesk packets (Name, Email, Phone, College, Branch, Graduation Year, CGPA, Skills, GitHub, LinkedIn, Portfolio).',
    permissions: ['activeTab', 'scripting', 'clipboardRead'],
    action: {
      default_popup: 'popup.html',
      default_title: 'ApplyDesk Autofill',
    },
  },
  null,
  2
);

const POPUP_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>ApplyDesk Autofill</title>
  <link rel="stylesheet" href="popup.css" />
</head>
<body>
  <div class="wrap">
    <div class="brand">ApplyDesk Autofill</div>
    <p class="desc">Click <strong>Autofill from clipboard</strong> after hitting <em>Copy Packet</em> in Needs Action, then attach your base PDF and submit.</p>
    <button id="fillClipBtn" class="btn primary">Autofill from clipboard</button>
    <textarea id="packetInput" rows="4" placeholder="Fallback: paste JSON packet here..."></textarea>
    <button id="fillPasteBtn" class="btn secondary">Autofill pasted packet</button>
    <div id="status" class="status"></div>
  </div>
  <script src="popup.js"></script>
</body>
</html>`;

const POPUP_CSS = `body {
  margin: 0;
  width: 310px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  background: #0b0d10;
  color: #e6eaf0;
}
.wrap { padding: 14px; display: flex; flex-direction: column; gap: 9px; }
.brand { font-size: 13px; font-weight: 600; letter-spacing: 0.01em; }
.desc { margin: 0; font-size: 11px; line-height: 1.45; color: #9aa3b2; }
textarea {
  width: 100%; box-sizing: border-box; border: 1px solid #242933; border-radius: 6px;
  padding: 7px; font-size: 10px; font-family: ui-monospace, SFMono-Regular, monospace;
  resize: vertical; background: #111419; color: #e6eaf0;
}
.btn {
  width: 100%; padding: 8px 10px; border-radius: 6px; font-size: 12px;
  font-weight: 500; cursor: pointer; border: 1px solid transparent;
}
.btn.primary { background: #3b82f6; color: #fff; }
.btn.primary:hover { background: #2563eb; }
.btn.secondary { background: #171b22; color: #e6eaf0; border-color: #242933; }
.btn.secondary:hover { background: #1f252e; }
.status { font-size: 11px; line-height: 1.35; min-height: 14px; color: #34d399; }
.status.error { color: #f87171; }`;

const POPUP_JS = `function setStatus(msg, isError) {
  const el = document.getElementById('status');
  el.textContent = msg;
  el.className = isError ? 'status error' : 'status';
}

function fillPageWithPacket(packet) {
  if (!packet || (packet.format !== 'APPLYDESK_AUTOFILL_V2' && packet.format !== 'APPLYDESK_AUTOFILL_V1')) {
    return { ok: false, error: 'Invalid packet format.' };
  }
  const p = packet.profile || {};
  const coverNote = packet.coverNote || '';

  function norm(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\\s+/g, ' ').trim();
  }

  function getFieldLabel(el) {
    const parts = [];
    if (el.id) {
      try {
        const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl) parts.push(lbl.innerText);
      } catch (e) {}
    }
    const parentLabel = el.closest('label');
    if (parentLabel) parts.push(parentLabel.innerText);
    if (el.getAttribute('aria-label')) parts.push(el.getAttribute('aria-label'));
    if (el.placeholder) parts.push(el.placeholder);
    if (el.name) parts.push(el.name.replace(/[_\\-]/g, ' '));
    if (el.id) parts.push(el.id.replace(/[_\\-]/g, ' '));
    const group = el.closest('[class*="field"], [class*="question"], [class*="form-group"], fieldset, .application-question');
    if (group) {
      const heading = group.querySelector('label, legend, h3, h4, .text');
      if (heading) parts.push(heading.innerText);
    }
    return norm(parts.join(' '));
  }

  function setNativeValue(el, value) {
    if (!value) return false;
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    return true;
  }

  function pickValue(label, type, tag) {
    if (type === 'email' || (label.includes('email') && !label.includes('confirm'))) return p.email;
    if (type === 'tel' || label.includes('phone') || label.includes('mobile') || label.includes('contact')) return p.phone;
    if (label.includes('linkedin')) return p.linkedinUrl;
    if (label.includes('github')) return p.githubUrl;
    if (label.includes('portfolio') || label.includes('personal website') || (label.includes('website') && !label.includes('company'))) return p.portfolioUrl || p.githubUrl;
    if (label.includes('first name') || label.includes('given name') || label === 'fname') return p.firstName;
    if (label.includes('last name') || label.includes('surname') || label.includes('family name') || label === 'lname') return p.lastName;
    if (label.includes('full name') || label === 'name' || label.includes('applicant name') || label.includes('your name')) return p.fullName;
    if (label.includes('college') || label.includes('university') || label.includes('institute') || label.includes('school')) return p.college;
    if (label.includes('branch') || label.includes('department') || label.includes('major') || label.includes('discipline') || label.includes('stream')) return p.branch;
    if (label.includes('cgpa') || label.includes('gpa') || label.includes('cpi') || label.includes('grade')) return p.cgpa;
    if (label.includes('graduation') || label.includes('passing year') || label.includes('batch') || label.includes('year of completion')) return p.graduationYear;
    if (label.includes('skill') || label.includes('tech stack') || label.includes('technologies')) return p.skills;
    if (label.includes('authorized') || label.includes('work authorization')) return p.workAuthorization;
    if ((label.includes('location') || label.includes('city') || label.includes('current address')) && !label.includes('relocat')) return p.location;
    if (label.includes('cover letter') || label.includes('cover note') || label.includes('statement of purpose') || (tag === 'TEXTAREA' && (label.includes('why') || label.includes('additional') || label.includes('message')))) return coverNote;
    return '';
  }

  let filled = 0;
  let resumeBoxes = 0;
  document.querySelectorAll('input, textarea, select').forEach(function (el) {
    if (el.disabled || el.readOnly) return;
    const type = (el.type || '').toLowerCase();
    if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'password' || type === 'checkbox' || type === 'radio') return;
    if (type === 'file') {
      const label = getFieldLabel(el);
      if (label.includes('resume') || label.includes('cv') || (el.accept && (el.accept.includes('pdf') || el.accept.includes('doc')))) {
        el.style.outline = '2px dashed #3b82f6';
        el.style.outlineOffset = '3px';
        resumeBoxes++;
      }
      return;
    }
    const label = getFieldLabel(el);
    if (!label) return;
    const val = pickValue(label, type, el.tagName);
    if (!val) return;
    if (el.tagName === 'SELECT') {
      const target = norm(val);
      const hit = Array.from(el.options || []).find(function (o) {
        const txt = norm(o.text);
        return txt === target || (target.length > 1 && (txt.includes(target) || target.includes(txt)));
      });
      if (hit && el.value !== hit.value) {
        el.value = hit.value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
        filled++;
      }
    } else if (!el.value) {
      if (setNativeValue(el, val)) filled++;
    }
  });
  return { ok: true, filled: filled, resumeBoxes: resumeBoxes };
}

async function runAutofill(rawText) {
  let packet;
  try {
    packet = JSON.parse(rawText);
  } catch (e) {
    setStatus('Clipboard is not a valid ApplyDesk JSON packet.', true);
    return;
  }
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs && tabs[0];
  if (!tab || !tab.id) {
    setStatus('No active browser tab found.', true);
    return;
  }
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: fillPageWithPacket,
      args: [packet],
    });
    let totalFilled = 0;
    let totalResume = 0;
    (results || []).forEach(function (r) {
      if (r && r.result && r.result.ok) {
        totalFilled += r.result.filled || 0;
        totalResume += r.result.resumeBoxes || 0;
      }
    });
    setStatus('Filled ' + totalFilled + ' field(s).' + (totalResume ? ' Resume upload highlighted.' : '') + ' Review & submit.', false);
  } catch (err) {
    setStatus('Could not run on this page. Reload the tab and retry.', true);
  }
}

document.getElementById('fillClipBtn').addEventListener('click', async function () {
  try {
    await runAutofill(await navigator.clipboard.readText());
  } catch (err) {
    setStatus('Clipboard blocked — paste packet below.', true);
  }
});

document.getElementById('fillPasteBtn').addEventListener('click', async function () {
  await runAutofill(document.getElementById('packetInput').value);
});`;

const README_TXT = `ApplyDesk Autofill Extension v2.0 (Chrome / Edge / Brave / Arc)
==============================================================

Install once:
1. Unzip this folder to a permanent location.
2. Open chrome://extensions and enable Developer mode.
3. Click "Load unpacked" and pick the unzipped folder.

Daily workflow:
1. In ApplyDesk -> Needs Action, click "Copy Packet" on any job/research row.
2. Open the link, click the ApplyDesk Autofill toolbar icon, and hit "Autofill from clipboard".
   It fills Name, Email, Phone, College, Branch, Graduation Year, CGPA, Skills, GitHub, LinkedIn, Portfolio, and any Tailor Note.
3. Attach your base PDF resume into the highlighted upload field, submit, and click "Mark Applied" in ApplyDesk.
`;

export async function downloadChromeExtensionZip(): Promise<void> {
  const zip = new JSZip();
  zip.file('manifest.json', MANIFEST_JSON);
  zip.file('popup.html', POPUP_HTML);
  zip.file('popup.css', POPUP_CSS);
  zip.file('popup.js', POPUP_JS);
  zip.file('README.txt', README_TXT);

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'applydesk-autofill-extension.zip';
  a.click();
  URL.revokeObjectURL(url);
}
