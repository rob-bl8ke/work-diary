import type { PlantUmlRenderDto } from '@work-diary/shared';
import { renderPlantUml } from './api';
import type { DrawWithConsent } from './DiagramBlock';

export const drawWithPlantUml: DrawWithConsent = async (source, consent) => {
  const result = await renderPlantUml(source, consent);
  switch (result.outcome) {
    case 'rendered':
      return { svg: result.svg, sentTo: result.sentTo };
    case 'consent-needed': {
      const because = result.configuredUnavailable ? 'The configured PlantUML server is unavailable.' : undefined;
      return { askToSendTo: result.destination, because };
    }
    case 'rejected': {
      const error = result.line === undefined ? result.message : `Line ${result.line}: ${result.message}`;
      return { error, sentTo: result.sentTo };
    }
    default:
      return { error: reasonFor(result) };
  }
};

/** What the reader is told where no server drew or rejected the diagram. */
function reasonFor(result: Extract<PlantUmlRenderDto, { outcome: 'unconfigured' | 'unavailable' | 'misconfigured' }>): string {
  switch (result.outcome) {
    case 'unconfigured':
      return 'No PlantUML server is configured. Set WORK_DIARY_PLANTUML_URL and restart the app; the README explains how.';
    case 'unavailable':
      return 'The PlantUML server is unavailable. Check that it is running.';
    case 'misconfigured':
      return result.message;
  }
}
