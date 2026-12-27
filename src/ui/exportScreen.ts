// A chart's card as a picture: its plots, and the words, swatches and bars around them, drawn onto a canvas where they
// are on screen. And what is selected on the charts, which an export keeps to.
import { onScreen } from '../app/exporting';
import { selectedSql } from './Kpis';
import { selectedElsewhere } from './takeaways';

/** What an SVG needs to look the same on its own, away from the page's styles. */
const STYLES = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'font-family', 'font-size', 'font-weight', 'font-variant-numeric', 'text-anchor', 'display', 'visibility', 'paint-order'];

async function svgImage(svg: SVGSVGElement, width: number, height: number) {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const from = [svg, ...svg.querySelectorAll('*')], to = [copy, ...copy.querySelectorAll<SVGElement>('*')];
  from.forEach((el, i) => {
    const style = getComputedStyle(el);
    for (const name of STYLES) (to[i] as SVGElement).style.setProperty(name, style.getPropertyValue(name));
  });
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', String(width));
  copy.setAttribute('height', String(height));
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  await image.decode();
  return image;
}

async function draw(el: Element, ctx: CanvasRenderingContext2D, origin: DOMRect): Promise<void> {
  const style = getComputedStyle(el), r = el.getBoundingClientRect();
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0 || el.classList.contains('sketch')) return;
  const x = r.left - origin.left, y = r.top - origin.top;
  if (el instanceof SVGSVGElement) {
    if (r.width && r.height) ctx.drawImage(await svgImage(el, r.width, r.height), x, y, r.width, r.height);
    return;
  }
  ctx.save();
  ctx.globalAlpha *= Number(style.opacity);
  if (style.backgroundColor !== 'rgba(0, 0, 0, 0)') { ctx.fillStyle = style.backgroundColor; ctx.fillRect(x, y, r.width, r.height); }
  if (parseFloat(style.borderTopWidth)) { ctx.fillStyle = style.borderTopColor; ctx.fillRect(x, y, r.width, 1); }
  if (style.overflow !== 'visible') { ctx.beginPath(); ctx.rect(x, y, r.width, r.height); ctx.clip(); }
  for (const child of el.childNodes) {
    if (child instanceof Element) await draw(child, ctx, origin);
    else if (child.textContent?.trim()) {
      const range = document.createRange();
      range.selectNodeContents(child);
      const at = range.getBoundingClientRect();
      ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      ctx.fillStyle = style.color;
      ctx.textBaseline = 'middle';
      // As wide as on screen at most, so a line cut short there is cut short here.
      ctx.fillText(child.textContent.trim(), at.left - origin.left, at.top - origin.top + at.height / 2, Math.max(1, Math.min(at.width, r.right - at.left)));
    }
  }
  ctx.restore();
}

async function png(tile: string, title: string, note: string): Promise<Blob> {
  const card = document.querySelector<HTMLElement>(`[data-tile="${CSS.escape(tile)}"]`), body = card?.querySelector<HTMLElement>(':scope > [data-body]');
  if (!card || !body) throw new Error('This chart is not on screen. Open the dashboard and try again.');
  const origin = body.getBoundingClientRect(), pad = 16, head = note ? 46 : 28, scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = (origin.width + pad * 2) * scale;
  canvas.height = (origin.height + pad * 2 + head) * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  // A canvas can't read `light-dark()`, so each colour is read as the page works it out.
  const color = (name: string) => {
    const probe = body.appendChild(document.createElement('i'));
    probe.style.color = `var(${name})`;
    const worked = getComputedStyle(probe).color;
    probe.remove();
    return worked;
  };
  const surface = getComputedStyle(card).backgroundColor;
  ctx.fillStyle = surface === 'rgba(0, 0, 0, 0)' ? color('--color-panel') : surface;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const font = getComputedStyle(body).fontFamily;
  ctx.textBaseline = 'top';
  ctx.fillStyle = color('--color-ink');
  ctx.font = `600 14px ${font}`;
  ctx.fillText(title, pad, pad, origin.width);
  if (note) { ctx.fillStyle = color('--color-muted'); ctx.font = `12px ${font}`; ctx.fillText(note, pad, pad + 20, origin.width); }
  ctx.translate(pad, pad + head);
  await draw(body, ctx, origin);
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('The picture could not be made.'))), 'image/png'));
}

onScreen({ png, selected: (tile) => (tile ? selectedElsewhere(tile) : selectedSql()) });
