import type { PlantUmlRenderDto } from '@work-diary/shared';
import { renderPlantUml } from './api';
import type { DrawDiagram } from './DiagramBlock';

export const drawWithPlantUml: DrawDiagram = async (source) => {
  const result = await renderPlantUml(source);
  if (result.outcome === 'rendered') return result.svg;
  throw new Error(reasonFor(result));
};

/** What the reader is told where there is no picture. */
function reasonFor(result: Exclude<PlantUmlRenderDto, { outcome: 'rendered' }>): string {
  switch (result.outcome) {
    case 'rejected':
      return result.line === undefined ? result.message : `Line ${result.line}: ${result.message}`;
    case 'unconfigured':
      return 'No PlantUML server is configured. Set WORK_DIARY_PLANTUML_URL and restart the app; the README explains how.';
    case 'unavailable':
      return 'The PlantUML server is unavailable. Check that it is running.';
    case 'misconfigured':
      return result.message;
  }
}
