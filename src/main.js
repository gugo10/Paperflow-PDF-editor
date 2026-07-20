import './style.css';
import { PDFDocument, degrees, rgb, StandardFonts } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const icons = {
  upload: '<svg viewBox="0 0 24 24"><path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v12m0 0 4.5-4.5M12 16l-4.5-4.5M5 20h14"/></svg>',
  rotate: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg>',
  sign: '<svg viewBox="0 0 24 24"><path d="M4 18c3-5 5-9 6-12 .5-1.5 2-2 2.5-.5.8 2.2-1.5 8-2.5 10.5 2-3 3.5-4 4-3 .4.7-.3 2.2 0 2.5.5.4 1.5-1.5 2.3-1.2.7.3-.2 1.8.7 2.2 1 .4 2.1-.7 2.5-1"/><path d="M4 21h16"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
};

const app = document.querySelector('#app');
let pages = [];
let files = new Map();
let selected = new Set();
let signature = null;
let draggedId = null;

app.innerHTML = `
  <header>
    <a class="brand" href="#"><span class="brand-mark">P</span><span>paperflow</span></a>
    <div class="header-actions">
      <button class="btn ghost" id="addFiles">${icons.upload} Add files</button>
      <button class="btn dark" id="exportPdf" disabled>${icons.download} Export PDF</button>
    </div>
  </header>
  <main>
    <section class="intro">
      <p class="eyebrow">YOUR DOCUMENT WORKSPACE</p>
      <h1>PDFs, finally<br><em>under control.</em></h1>
      <p class="lede">Merge, organize, rotate and sign your documents.<br>Private by design — your files never leave this browser.</p>
    </section>
    <section id="emptyState" class="dropzone">
      <div class="drop-icon">${icons.upload}</div>
      <h2>Drop your PDFs here</h2>
      <p>or choose files from your computer</p>
      <button class="btn coral" id="chooseFiles">Choose PDF files</button>
      <small>PDF files · Multiple files supported</small>
    </section>
    <section id="workspace" class="workspace hidden">
      <div class="toolbar">
        <div><strong id="pageCount">0 pages</strong><span id="selectText">Click pages to select</span></div>
        <div class="tools">
          <button class="tool" id="signBtn">${icons.sign}<span>Sign</span></button>
          <button class="tool" id="rotateBtn">${icons.rotate}<span>Rotate</span></button>
          <button class="tool danger" id="deleteBtn">${icons.trash}<span>Delete</span></button>
        </div>
      </div>
      <div id="pageGrid" class="page-grid"></div>
      <button class="add-more" id="addMore">${icons.upload} Add another PDF</button>
    </section>
  </main>
  <input id="fileInput" type="file" accept="application/pdf,.pdf" multiple hidden />
  <div id="signatureModal" class="modal hidden" role="dialog" aria-modal="true">
    <div class="modal-card">
      <button class="icon-btn modal-close" aria-label="Close">${icons.close}</button>
      <p class="eyebrow">CREATE SIGNATURE</p>
      <h2>Add your signature</h2>
      <div class="tabs"><button class="active" data-tab="draw">Draw</button><button data-tab="type">Type</button></div>
      <div class="signature-panel" data-panel="draw">
        <canvas id="signatureCanvas" width="640" height="220"></canvas>
        <button class="text-btn" id="clearSignature">Clear</button>
      </div>
      <div class="signature-panel hidden" data-panel="type">
        <input id="typedSignature" maxlength="40" placeholder="Type your name" />
        <div id="typedPreview">Your signature</div>
      </div>
      <p class="modal-note">The signature will be placed near the bottom-right of each selected page.</p>
      <button class="btn dark full" id="applySignature">Apply to selected pages</button>
    </div>
  </div>
  <div id="toast" class="toast"></div>
`;

const $ = (s) => document.querySelector(s);
const input = $('#fileInput');
['#chooseFiles', '#addFiles', '#addMore'].forEach(s => $(s).addEventListener('click', () => input.click()));
input.addEventListener('change', e => importFiles(e.target.files));

document.addEventListener('dragover', e => { e.preventDefault(); $('#emptyState').classList.add('dragging'); });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) $('#emptyState').classList.remove('dragging'); });
document.addEventListener('drop', e => { e.preventDefault(); $('#emptyState').classList.remove('dragging'); importFiles(e.dataTransfer.files); });

async function importFiles(fileList) {
  const pdfFiles = [...fileList].filter(f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
  if (!pdfFiles.length) return showToast('Please choose a PDF file.');
  showToast(`Importing ${pdfFiles.length} file${pdfFiles.length > 1 ? 's' : ''}…`, true);
  try {
    let importedPages = 0;
    for (const file of pdfFiles) {
      const key = `${file.name}-${file.size}-${file.lastModified}-${crypto.randomUUID()}`;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const loadingTask = pdfjsLib.getDocument({
        data: bytes.slice(),
        // Required for scanned PDFs that use CCITT/JBIG2 or JPEG2000 images.
        wasmUrl: new URL('./pdfjs-wasm/', window.location.href).href,
        // Large scanned PDFs often contain full-resolution photos per page.
        // Let PDF.js downsample those images before they reach a thumbnail canvas.
        canvasMaxAreaInBytes: 16 * 1024 * 1024,
      });
      loadingTask.onProgress = ({ loaded, total }) => {
        if (total) showToast(`Opening PDF… ${Math.round((loaded / total) * 100)}%`, true);
      };
      const renderDoc = await loadingTask.promise;
      files.set(key, { name: file.name, bytes });
      const newPages = Array.from({ length: renderDoc.numPages }, (_, i) => ({
        id: crypto.randomUUID(), fileKey: key, sourceIndex: i, rotation: 0,
        thumb: null, width: 0, height: 0, signatures: [], previewError: false,
      }));
      pages.push(...newPages);
      importedPages += newPages.length;
      render();

      let nextIndex = 0;
      let completed = 0;
      const renderNext = async () => {
        while (nextIndex < newPages.length) {
          const index = nextIndex++;
          const item = newPages[index];
          let page;
          let renderTask;
          let timeout;
          try {
            page = await renderDoc.getPage(index + 1);
            const base = page.getViewport({ scale: 1 });
            const scale = Math.min(0.55, 145 / base.width);
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
            renderTask = page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport });
            await Promise.race([
              renderTask.promise,
              new Promise((_, reject) => {
                timeout = setTimeout(() => {
                  renderTask.cancel();
                  reject(new Error('Thumbnail timed out'));
                }, 12000);
              }),
            ]);
            item.width = base.width; item.height = base.height;
            item.thumb = canvas.toDataURL('image/jpeg', .72);
          } catch (previewError) {
            console.warn(`Preview failed for page ${index + 1}`, previewError);
            item.previewError = true;
          } finally {
            clearTimeout(timeout);
            page?.cleanup();
          }
          completed += 1;
          updatePagePreview(item);
          showToast(`Loading previews… ${completed} of ${newPages.length}`, true);
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, newPages.length) }, renderNext));
    }
    input.value = '';
    render();
    showToast(`${importedPages} page${importedPages === 1 ? '' : 's'} ready.`);
  } catch (err) { console.error(err); showToast('That PDF could not be opened. It may be encrypted.'); }
}

function render() {
  $('#emptyState').classList.toggle('hidden', pages.length > 0);
  $('#workspace').classList.toggle('hidden', pages.length === 0);
  $('#exportPdf').disabled = pages.length === 0;
  $('#pageCount').textContent = `${pages.length} page${pages.length === 1 ? '' : 's'}`;
  $('#selectText').textContent = selected.size ? `${selected.size} selected` : 'Click pages to select · drag to reorder';
  const grid = $('#pageGrid'); grid.innerHTML = '';
  pages.forEach((p, index) => {
    const el = document.createElement('article');
    el.className = `page-card${selected.has(p.id) ? ' selected' : ''}`;
    el.draggable = true; el.dataset.id = p.id;
    const preview = p.thumb
      ? `<img src="${p.thumb}" style="transform:rotate(${p.rotation}deg)" alt="Page ${index + 1}">`
      : p.previewError
        ? `<div class="preview-error">Preview unavailable</div>`
        : `<div class="preview-loading"><span></span><small>Rendering…</small></div>`;
    el.innerHTML = `<div class="page-paper">${preview}${p.signatures.length ? `<span class="signed-badge">Signed</span>` : ''}<span class="check">✓</span></div><div class="page-meta"><span>Page ${index + 1}</span><small>${files.get(p.fileKey).name}</small></div>`;
    el.addEventListener('click', () => { selected.has(p.id) ? selected.delete(p.id) : selected.add(p.id); render(); });
    el.addEventListener('dragstart', () => { draggedId = p.id; el.classList.add('dragging-card'); });
    el.addEventListener('dragend', () => { draggedId = null; el.classList.remove('dragging-card'); });
    el.addEventListener('dragover', e => e.preventDefault());
    el.addEventListener('drop', e => { e.preventDefault(); if (!draggedId || draggedId === p.id) return; const from = pages.findIndex(x => x.id === draggedId); const to = pages.findIndex(x => x.id === p.id); pages.splice(to, 0, pages.splice(from, 1)[0]); render(); });
    grid.append(el);
  });
}

function updatePagePreview(page) {
  const card = document.querySelector(`.page-card[data-id="${page.id}"]`);
  if (!card) return;
  const old = card.querySelector('.preview-loading, .preview-error, img');
  const replacement = page.thumb ? document.createElement('img') : document.createElement('div');
  if (page.thumb) {
    replacement.src = page.thumb;
    replacement.alt = card.querySelector('.page-meta span').textContent;
    replacement.style.transform = `rotate(${page.rotation}deg)`;
  } else {
    replacement.className = 'preview-error';
    replacement.textContent = 'Preview unavailable';
  }
  old?.replaceWith(replacement);
}

function activePages() { return selected.size ? pages.filter(p => selected.has(p.id)) : []; }
$('#rotateBtn').addEventListener('click', () => { if (!selected.size) return showToast('Select one or more pages first.'); activePages().forEach(p => p.rotation = (p.rotation + 90) % 360); render(); });
$('#deleteBtn').addEventListener('click', () => { if (!selected.size) return showToast('Select the pages you want to remove.'); pages = pages.filter(p => !selected.has(p.id)); selected.clear(); render(); });

const modal = $('#signatureModal');
$('#signBtn').addEventListener('click', () => { if (!selected.size) return showToast('Select the pages you want to sign.'); modal.classList.remove('hidden'); setupCanvas(); });
$('.modal-close').addEventListener('click', () => modal.classList.add('hidden'));
modal.addEventListener('click', e => { if (e.target === modal) modal.classList.add('hidden'); });
document.querySelectorAll('.tabs button').forEach(btn => btn.addEventListener('click', () => {
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('active', x === btn));
  document.querySelectorAll('.signature-panel').forEach(x => x.classList.toggle('hidden', x.dataset.panel !== btn.dataset.tab));
}));
$('#typedSignature').addEventListener('input', e => $('#typedPreview').textContent = e.target.value || 'Your signature');

let drawing = false;
function setupCanvas() {
  const c = $('#signatureCanvas'), ctx = c.getContext('2d');
  ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#17201e';
}
function point(e) { const c = $('#signatureCanvas'), r = c.getBoundingClientRect(); const t = e.touches?.[0] || e; return [(t.clientX-r.left)*c.width/r.width, (t.clientY-r.top)*c.height/r.height]; }
$('#signatureCanvas').addEventListener('pointerdown', e => { drawing = true; const ctx=e.target.getContext('2d'); ctx.beginPath(); ctx.moveTo(...point(e)); e.target.setPointerCapture(e.pointerId); });
$('#signatureCanvas').addEventListener('pointermove', e => { if (!drawing) return; const ctx=e.target.getContext('2d'); ctx.lineTo(...point(e)); ctx.stroke(); });
$('#signatureCanvas').addEventListener('pointerup', () => drawing = false);
$('#clearSignature').addEventListener('click', () => { const c=$('#signatureCanvas'); c.getContext('2d').clearRect(0,0,c.width,c.height); });

$('#applySignature').addEventListener('click', () => {
  const tab = $('.tabs button.active').dataset.tab;
  if (tab === 'draw') {
    const c = $('#signatureCanvas');
    if (!c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i) => i%4===3 && v)) return showToast('Draw your signature first.');
    signature = { type: 'image', value: c.toDataURL('image/png') };
  } else {
    const value = $('#typedSignature').value.trim(); if (!value) return showToast('Type your name first.'); signature = { type: 'text', value };
  }
  activePages().forEach(p => p.signatures = [{ ...signature }]);
  modal.classList.add('hidden'); render(); showToast(`Signature added to ${selected.size} page${selected.size === 1 ? '' : 's'}.`);
});

$('#exportPdf').addEventListener('click', async () => {
  if (!pages.length) return;
  const btn = $('#exportPdf'); btn.disabled = true; btn.innerHTML = 'Preparing…';
  try {
    const out = await PDFDocument.create();
    const loaded = new Map();
    const font = await out.embedFont(StandardFonts.TimesRomanItalic);
    for (const item of pages) {
      if (!loaded.has(item.fileKey)) loaded.set(item.fileKey, await PDFDocument.load(files.get(item.fileKey).bytes));
      const [page] = await out.copyPages(loaded.get(item.fileKey), [item.sourceIndex]);
      page.setRotation(degrees((page.getRotation().angle + item.rotation) % 360));
      out.addPage(page);
      const { width, height } = page.getSize();
      for (const sig of item.signatures) {
        if (sig.type === 'image') {
          const png = await out.embedPng(sig.value); const dims = png.scale(1); const w = Math.min(width*.28, 150); const h = w * dims.height/dims.width;
          page.drawImage(png, { x: width-w-42, y: 48, width:w, height:h });
        } else {
          const size = Math.min(28, width / Math.max(sig.value.length*.55, 8));
          page.drawText(sig.value, { x: width - Math.min(180, sig.value.length*size*.5) - 42, y: 58, size, font, color: rgb(.07,.1,.09) });
        }
      }
    }
    const bytes = await out.save();
    const blob = new Blob([bytes], { type:'application/pdf' });
    const url = URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download='paperflow-document.pdf'; a.click(); setTimeout(()=>URL.revokeObjectURL(url), 1000);
    showToast('Your PDF is ready.');
  } catch (err) { console.error(err); showToast('Export failed. One of the PDFs may be password protected.'); }
  finally { btn.disabled=false; btn.innerHTML=`${icons.download} Export PDF`; }
});

function showToast(message, sticky=false) { const t=$('#toast'); t.textContent=message; t.classList.add('show'); clearTimeout(t.timer); if(!sticky) t.timer=setTimeout(()=>t.classList.remove('show'), 2800); }
