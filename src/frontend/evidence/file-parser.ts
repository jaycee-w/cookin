import type { EvidenceInput } from '@/shared/decision-schema';
import { checkOfficeZip, textExcerpts, transcriptExcerpts, type Excerpts } from '@/shared/text-excerpts';

function markupExcerpts(markup: string, fallback: string) {
  // Template content is inert. Work only with its text nodes and never insert imported HTML into the page.
  const template = document.createElement('template');
  template.innerHTML = markup;
  for (const node of template.content.querySelectorAll('script,style,template,iframe,object,noscript,nav,footer')) node.remove();
  let heading = fallback;
  const excerpts: Excerpts = [];
  for (const node of template.content.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,tr,pre')) {
    const text = node.textContent?.trim();
    if (!text) continue;
    if (/^H[1-6]$/.test(node.tagName)) heading = text.slice(0, 200);
    else if (node.closest('tr,li') === node || !node.closest('tr,li')) excerpts.push(...textExcerpts(text, heading));
    if (excerpts.length >= 75) break;
  }
  return excerpts.length ? excerpts.slice(0, 75) : textExcerpts(template.content.textContent ?? '', fallback);
}

export async function parseLocalFile(file: File, pdfOptions: { pages?: number[]; ocr?: boolean } = {}) {
  if (file.size > 12_000_000) throw new Error('Select a file smaller than 12 MB.');
  const extension = file.name.toLowerCase().split('.').at(-1) ?? '';
  const coverage: EvidenceInput['coverage'] = ['csv', 'xlsx'].includes(extension) ? 'rows' : ['srt', 'vtt'].includes(extension) ? 'transcript' : 'excerpt';
  let excerpts: Excerpts;
  let scanned: number[] = [];
  let truncated = false;
  if (extension === 'csv') {
    const { default: Papa } = await import('papaparse');
    const parsed = Papa.parse<string[]>(await file.text(), { skipEmptyLines: 'greedy', preview: 81 });
    if (parsed.errors.some(issue => issue.type === 'Quotes')) throw new Error('Check the quoting in this CSV.');
    const [head, ...lines] = parsed.data;
    excerpts = lines.slice(0, 75).map((line, index) => ({
      locator: 'CSV data row ' + (index + 1), text: line.map((value, col) => (head[col] || 'Column ' + (col + 1)) + ': ' + value).join(' | ').slice(0, 1600),
    }));
    truncated = lines.length > 75;
  } else if (extension === 'xlsx') {
    const data = await file.arrayBuffer();
    checkOfficeZip(data);
    const module = await import('exceljs');
    const ExcelJS = module.default ?? module;
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(data);
    excerpts = [];
    for (const sheet of book.worksheets) {
      for (let index = 1; index <= Math.min(sheet.rowCount, 250); index++) {
        const row = sheet.getRow(index);
        const values = [];
        for (let column = 1; column <= Math.min(row.cellCount, 45); column++) {
          const cell = row.getCell(column).text.trim();
          if (cell) values.push(row.getCell(column).address + ': ' + cell);
        }
        if (values.length) excerpts.push({ locator: sheet.name + ' · row ' + index, text: values.join(' | ').slice(0, 1600) });
      }
      if (sheet.rowCount > 250) truncated = true;
    }
    truncated ||= excerpts.length > 75;
  } else if (extension === 'docx') {
    const data = await file.arrayBuffer();
    checkOfficeZip(data);
    const mammoth = await import('mammoth');
    const doc = await mammoth.convertToHtml({ arrayBuffer: data }, { ignoreEmptyParagraphs: true });
    excerpts = markupExcerpts(doc.value, 'Document');
  } else if (extension === 'pdf') {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';
    const loading = pdfjs.getDocument({ data: await file.arrayBuffer() });
    const pdf = await loading.promise;
    let ocrWorker: Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>> | undefined;
    excerpts = [];
    try {
      const pages = pdfOptions.pages ?? Array.from({ length: Math.min(pdf.numPages, 50) }, (_, index) => index + 1);
      truncated = !pdfOptions.pages && pdf.numPages > pages.length;
      for (const number of pages) {
        const page = await pdf.getPage(number);
        const content = await page.getTextContent();
        let text = content.items.flatMap(item => 'str' in item ? [item.str] : []).join(' ').trim();
        if (!text && pdfOptions.ocr) {
          const { createWorker } = await import('tesseract.js');
          ocrWorker ??= await createWorker('eng', 1, {
            workerPath: '/vendor/ocr/worker.min.js', corePath: '/vendor/ocr', langPath: '/vendor/ocr', cacheMethod: 'none',
          });
          const canvas = document.createElement('canvas');
          const bounds = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: Math.min(2, 2100 / Math.max(bounds.width, bounds.height)) });
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          await page.render({ canvas, viewport }).promise;
          text = (await ocrWorker.recognize(canvas)).data.text.trim();
          canvas.width = 0;
        }
        if (!text) scanned.push(number);
        else excerpts.push(...textExcerpts(text, 'PDF page ' + number));
        page.cleanup();
      }
    } finally {
      await ocrWorker?.terminate();
      await loading.destroy();
    }
  } else if (['txt', 'md', 'html', 'vtt', 'srt'].includes(extension)) {
    const value = await file.text();
    excerpts = extension === 'html' ? markupExcerpts(value, 'Webpage')
      : coverage === 'transcript' ? transcriptExcerpts(value) : textExcerpts(value, 'Text');
  } else {
    throw new Error('Choose a supported file. Save legacy Excel or Word documents as .xlsx or .docx first.');
  }
  truncated ||= excerpts.length > 75;
  return {
    item: {
      title: file.name.slice(0, 240), origin: file.name.slice(0, 700), sourceKey: 'file:' + file.name.slice(0, 680),
      kind: 'internal', coverage, excerpts: excerpts.slice(0, 75), modelAllowed: false,
    } satisfies EvidenceInput,
    scanned, truncated,
  };
}
