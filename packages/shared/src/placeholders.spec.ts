import { describe, expect, it } from 'vitest';
import { extractVariables, findPlaceholders, renderPlaceholders } from './index';

const render = (body: string, values: Record<string, string>) => renderPlaceholders(body, new Map(Object.entries(values)));

describe('finding placeholders', () => {
  it('gives one variable per distinct name, in the order first written', () => {
    const body = 'Deploy {{svc}} {{version}} to {{env}}, then check {{svc}}.';

    expect(extractVariables(body)).toEqual(['svc', 'version', 'env']);
    expect(findPlaceholders(body).map((p) => p.name)).toEqual(['svc', 'version', 'env', 'svc']);
  });

  it.each(['svc', '_svc', 'Svc2', 'svc_name', 'svc.name', 'svc-name'])('takes %s as a name', (name) => {
    expect(extractVariables(`a {{${name}}} b`)).toEqual([name]);
  });

  it('allows spaces just inside the delimiters', () => {
    expect(extractVariables('{{ svc }} and {{svc}}')).toEqual(['svc']);
    expect(render('{{ svc }}', { svc: 'api' })).toBe('api');
  });

  it.each([
    '@{ Force = $true }',
    '{{a b}}',
    '{{2fa}}',
    '{{.Values.image}}',
    '{{-name}}',
    '{{svc | upper}}',
    '{{}}',
    '{{ }}',
    '{{\nsvc\n}}',
    '{svc}',
  ])('leaves %j alone', (body) => {
    expect(findPlaceholders(body)).toEqual([]);
    expect(render(body, { svc: 'x', a: 'x', Force: 'x' })).toBe(body);
  });

  it('finds a placeholder after an opening pair that is not one', () => {
    expect(extractVariables('{{a b {{svc}}')).toEqual(['svc']);
  });
});

describe('Mermaid fences', () => {
  it.each([
    ['backticks', '```mermaid\ngraph TD\n  A{{hexagon}}\n```'],
    ['tildes', '~~~mermaid\ngraph TD\n  A{{hexagon}}\n~~~'],
    ['words after the language', '```mermaid title\n  A{{hexagon}}\n```'],
    ['an encoded space after the language', '```mermaid&#x20;title\n  A{{hexagon}}\n```'],
    ['a list item','- Flow:\n\n  - ```mermaid\n    A{{hexagon}}\n    ```'],
    ['a quote', '> ```mermaid\n> A{{hexagon}}\n> ```'],
    ['a footnote', 'Note[^1].\n\n[^1]: Flow:\n\n    ```mermaid\n    A{{hexagon}}\n    ```'],
    ['Windows line endings', '```mermaid\r\n  A{{hexagon}}\r\n```\r\n'],
    ['no closing fence', '```mermaid\n  A{{hexagon}}'],
  ])('are skipped, written with %s', (_, body) => {
    expect(extractVariables(body)).toEqual([]);
    expect(render(body, { hexagon: 'x' })).toBe(body);
  });

  it('are looked for however deeply the body nests', () => {
    expect(extractVariables(`${'> '.repeat(5000)}{{svc}}`)).toEqual(['svc']);
  });

  it('are the only thing skipped around them', () => {
    const body = '{{before}}\n\n```mermaid\nA{{hexagon}}\n```\n\n{{after}}';

    expect(extractVariables(body)).toEqual(['before', 'after']);
    expect(render(body, { before: '1', hexagon: 'x', after: '2' })).toBe('1\n\n```mermaid\nA{{hexagon}}\n```\n\n2');
  });

  it.each([
    ['a shell fence', '```bash\nkubectl get {{svc}}\n```'],
    ['a fence naming no language', '```\n{{svc}}\n```'],
    ['an indented code block', 'Run:\n\n    kubectl get {{svc}}'],
    ['inline code', 'Run `kubectl get {{svc}}`.'],
    ['a table', '| a |\n| - |\n| {{svc}} |'],
  ])('unlike %s, which is filled in', (_, body) => {
    expect(extractVariables(body)).toEqual(['svc']);
    expect(render(body, { svc: 'api' })).toBe(body.replace('{{svc}}', 'api'));
  });
});

describe('rendering', () => {
  it('puts a value into every placeholder of its name', () => {
    expect(render('{{svc}}-{{env}} {{svc}}', { svc: 'api', env: 'qa' })).toBe('api-qa api');
  });

  it.each([
    ['no value', {}],
    ['an empty value', { svc: '' }],
    ['a value of spaces', { svc: '  ' }],
  ])('leaves a placeholder with %s as written', (_, values) => {
    expect(render('Run {{ svc }} in {{env}}', { ...values, env: 'qa' })).toBe('Run {{ svc }} in qa');
  });

  it('inserts a value exactly, without reading it as a pattern or a placeholder', () => {
    expect(render('{{a}} {{b}}', { a: " $& $1 {{b}} ", b: 'two' })).toBe(' $& $1 {{b}}  two');
  });

  it('treats names that every object has like any other', () => {
    expect(render('{{constructor}} {{toString}}', {})).toBe('{{constructor}} {{toString}}');
  });
});
