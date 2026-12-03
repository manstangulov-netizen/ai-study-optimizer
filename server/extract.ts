import JSZip from 'jszip';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_CHARS = 200_000;

/** Extracts plain text from TXT, DOCX and PDF uploads. Images return null (the model reads them directly). */
export async function extractText(ext: string, buf: Buffer): Promise<string | null> {
  if (ext === '.txt') return buf.toString('utf8').replace(/^﻿/, '').slice(0, MAX_CHARS);
  if (ext === '.docx') return docxText(buf);
  if (ext === '.pdf') return pdfText(buf);
  return null;
}

async function docxText(buf: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const doc = zip.file('word/document.xml');
  if (!doc) throw new Error('not a docx');
  const xml = await doc.async('string');
  const text = xml
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.slice(0, MAX_CHARS);
}

async function pdfText(buf: Buffer): Promise<string> {
  const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const fontsDir = fileURLToPath(new URL('./standard_fonts/', import.meta.resolve('pdfjs-dist/package.json')));
  const task = pdfjs.getDocument({
    data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: false, disableFontFace: true,
    standardFontDataUrl: fontsDir.endsWith(path.sep) ? fontsDir : fontsDir + path.sep, verbosity: 0,
  });
  const doc = await task.promise;
  let out = '';
  const pages = Math.min(doc.numPages, 100);
  for (let i = 1; i <= pages && out.length < MAX_CHARS; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let line = '';
    for (const item of content.items as any[]) {
      line += item.str;
      if (item.hasEOL) { out += line + '\n'; line = ''; }
    }
    out += line + '\n\n';
  }
  await task.destroy();
  return out.replace(/[ \t]+\n/g, '\n').trim().slice(0, MAX_CHARS);
}
