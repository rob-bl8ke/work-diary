import type { DrawDiagram } from './DiagramBlock';

declare global {
  interface Window {
    drawMermaid?: DrawDiagram;
  }
}

let frameDraw: Promise<DrawDiagram> | undefined;

/** The drawing function of the Mermaid frame, which is added to the page, and Mermaid downloaded, on first use. */
export function openMermaidFrame(): Promise<DrawDiagram> {
  frameDraw ??= new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.src = '/mermaid-frame.html';
    // Off screen, but still laid out: Mermaid measures text to draw.
    frame.className = 'mermaid-frame';
    frame.title = 'Diagram drawing';
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    const fail = () => {
      frame.remove();
      // The next diagram tries again.
      frameDraw = undefined;
      reject(new Error('Mermaid could not be loaded.'));
    };
    // The frame's scripts are modules, so they have run by the time it reports having loaded.
    frame.onload = () => {
      const draw = frame.contentWindow?.drawMermaid;
      if (draw) resolve(draw);
      else fail();
    };
    frame.onerror = fail;
    document.body.append(frame);
  });
  return frameDraw;
}
