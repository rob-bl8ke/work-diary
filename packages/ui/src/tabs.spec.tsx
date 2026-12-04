import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Tabs } from './Tabs';

describe('a single tab', () => {
  it('shows its content with no tab strip', () => {
    render(<Tabs label="Views" tabs={[{ id: 'document', label: 'Document', content: <p>The body</p> }]} />);

    expect(screen.getByText('The body')).toBeVisible();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByRole('tabpanel')).not.toBeInTheDocument();
  });
});

const two = [
  { id: 'document', label: 'Document', content: <p>The body</p> },
  { id: 'variables', label: 'Variables', content: <p>The fields</p> },
];
const three = [...two, { id: 'history', label: 'History', content: <p>The past</p> }];

const tab = (name: string) => screen.getByRole('tab', { name });

describe('two or more tabs', () => {
  it('draws a named tab strip with the first tab selected and labelling its panel', () => {
    render(<Tabs label="Views" tabs={two} />);

    expect(screen.getByRole('tablist', { name: 'Views' })).toBeInTheDocument();
    expect(tab('Document')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Variables')).toHaveAttribute('aria-selected', 'false');
    const panel = screen.getByRole('tabpanel', { name: 'Document' });
    expect(tab('Document')).toHaveAttribute('aria-controls', panel.id);
    expect(screen.getByText('The fields')).not.toBeVisible();
  });

  it('shows the panel of a clicked tab', async () => {
    render(<Tabs label="Views" tabs={two} />);

    await userEvent.click(tab('Variables'));

    expect(tab('Variables')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Variables' })).toHaveTextContent('The fields');
    expect(screen.getByText('The body')).not.toBeVisible();
  });
});

describe('keyboard', () => {
  it('puts only the selected tab in the Tab order', async () => {
    render(<Tabs label="Views" tabs={two} />);

    await userEvent.tab();
    expect(tab('Document')).toHaveFocus();
    expect(tab('Variables')).toHaveAttribute('tabindex', '-1');
    // Next stop is the panel, not the other tab.
    await userEvent.tab();
    expect(screen.getByRole('tabpanel', { name: 'Document' })).toHaveFocus();
  });

  it.each([
    ['{ArrowRight}', ['Variables']],
    ['{ArrowRight}{ArrowRight}', ['History']],
    ['{ArrowRight}{ArrowRight}{ArrowRight}', ['Document']],
    ['{ArrowLeft}', ['History']],
    ['{End}', ['History']],
    ['{End}{Home}', ['Document']],
  ])('%s selects and focuses %s', async (keys, [name]) => {
    render(<Tabs label="Views" tabs={three} />);

    await userEvent.tab();
    await userEvent.keyboard(keys);

    expect(tab(name!)).toHaveFocus();
    expect(tab(name!)).toHaveAttribute('aria-selected', 'true');
    expect(tab(name!)).toHaveAttribute('tabindex', '0');
  });
});

describe('keys with a modifier', () => {
  it('leaves Alt+Left to the browser, which goes Back', async () => {
    render(<Tabs label="Views" tabs={two} />);

    await userEvent.tab();
    await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}');

    expect(tab('Document')).toHaveAttribute('aria-selected', 'true');
  });
});

describe('hidden panels', () => {
  const editor = [
    { id: 'document', label: 'Document', content: <textarea aria-label="Draft" /> },
    two[1]!,
  ];

  it('stay mounted, so what was typed in one is there on return', async () => {
    render(<Tabs label="Views" tabs={editor} />);
    const draft = screen.getByRole('textbox', { name: 'Draft' });
    await userEvent.type(draft, 'half a thought');

    await userEvent.click(tab('Variables'));
    expect(draft).toBeInTheDocument();
    expect(draft).not.toBeVisible();
    await userEvent.click(tab('Document'));

    expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(draft);
    expect(draft).toHaveValue('half a thought');
  });

  it('the first panel is not remounted when a second tab appears or goes', () => {
    const { rerender } = render(<Tabs label="Views" tabs={editor.slice(0, 1)} />);
    const draft = screen.getByRole('textbox', { name: 'Draft' });

    rerender(<Tabs label="Views" tabs={editor} />);
    expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(draft);
    rerender(<Tabs label="Views" tabs={editor.slice(0, 1)} />);
    expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(draft);
  });

  it('falls back to the first tab when the selected one goes', async () => {
    const { rerender } = render(<Tabs label="Views" tabs={two} />);
    await userEvent.click(tab('Variables'));

    rerender(<Tabs label="Views" tabs={two.slice(0, 1)} />);

    expect(screen.getByText('The body')).toBeVisible();
  });
});
