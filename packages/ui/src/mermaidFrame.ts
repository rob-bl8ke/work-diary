// Runs inside the frame mermaid-frame.html loads, never in the app's own page: Mermaid measures a
// diagram by putting it in a page, and the frame's Content-Security-Policy is what stops labels,
// images and styles in a diagram from loading anything, or running script, while it does.
import mermaid from 'mermaid';
import type { DrawDiagram } from './DiagramBlock';

mermaid.initialize({
  startOnLoad: false,
  securityLevel: 'strict',
  // A failure is reported to the app, which shows it; Mermaid draws nothing of its own.
  suppressErrorRendering: true,
  theme: 'neutral',
  fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
});

let drawn = 0;

export const drawMermaid: DrawDiagram = async (source) => {
  drawn += 1;
  const { svg } = await mermaid.render(`mermaid-${drawn}`, source);
  return standaloneSvg(svg);
};

/** Mermaid's markup as an SVG document that can be shown as an image, at the size it was drawn. */
function standaloneSvg(markup: string): string {
  // Parsed as HTML, which is how Mermaid wrote it: labels may hold tags that XML would reject.
  const svg = new DOMParser().parseFromString(markup, 'text/html').querySelector('svg');
  if (!svg) throw new Error('Mermaid returned no picture.');
  const [, , width, height] = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/);
  if (width && height) {
    // As drawn, the SVG stretches to whatever holds it, which an image cannot size itself from.
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    svg.style.removeProperty('max-width');
  }
  return new XMLSerializer().serializeToString(svg);
}

window.drawMermaid = drawMermaid;
