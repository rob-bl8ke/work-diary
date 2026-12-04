import { describe, expect, it } from 'vitest';
import { extractVariables, findPlaceholders, findUnknownTransforms, renderPlaceholders } from './index';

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
    '{{svc |}}',
    '{{a || b}}',
    '{{svc | default("a)}}',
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

describe('piped placeholders', () => {
  it('render their value through the transform, and share the field of their name', () => {
    expect(extractVariables('{{svc | upper}} {{svc|lower}} {{ svc }}')).toEqual(['svc']);
    expect(render('{{svc | upper}} {{svc|lower}} {{ svc }}', { svc: 'Api' })).toBe('API api Api');
  });
});

describe('each transform', () => {
  it.each([
    ['upper', 'My api', 'MY API'],
    ['lower', 'My API', 'my api'],
    ['capitalize', 'my API', 'My API'],
    ['title_case', 'the quick-fix of API', 'The Quick-Fix Of API'],
    ['trim', '  a  b  ', 'a  b'],
    ['remove_spaces', ' My  Service ', 'MyService'],
    ['collapse_spaces', '  a \t  b  ', 'a b'],
    ['snake_case', ' My  New Service ', 'my_new_service'],
    ['kebab_case', ' My  New Service ', 'my-new-service'],
    ['camel_case', ' MY new  SERVICE ', 'myNewService'],
    ['pascal_case', ' MY new  SERVICE ', 'MyNewService'],
    ['replace(".", "_")', '1.2.3', '1_2_3'],
    ['replace(".")', '1.2.3', '123'],
    ['default("N/A")', 'given', 'given'],
    ['truncate(3)', 'hello', 'hel'],
    ['truncate(0)', 'hello', ''],
    ['truncate(9)', 'hello', 'hello'],
    ['pad_left(5, "0")', '42', '00042'],
    ['pad_left(4)', '42', '  42'],
    ['pad_right(5, ".")', 'hi', 'hi...'],
    ['pad_right(4)', 'hi', 'hi  '],
  ])('%s turns %j into %j', (transform, value, expected) => {
    expect(render(`{{v | ${transform}}}`, { v: value })).toBe(expected);
  });

  it.each(["don't", 'don’t'])('title_case does not capitalise after the apostrophe of %s', (word) => {
    expect(render('{{v | title_case}}', { v: word })).toBe(`D${word.slice(1)}`);
  });

  it('title_case capitalises a word opened by a quote, and one starting with an accent', () => {
    expect(render('{{v | title_case}}', { v: "'quoted' éclair" })).toBe("'Quoted' Éclair");
  });

  it.each([
    'truncate(x)',
    'truncate',
    'truncate()',
    'truncate(-1)',
    'truncate(1.5)',
    'pad_left(x, "0")',
    'pad_left',
    'pad_right(x, "0")',
    'pad_right(999999999999)',
    'replace',
    'replace("", "x")',
  ])('%s leaves the value unchanged', (transform) => {
    expect(render(`{{v | ${transform}}}`, { v: 'hello' })).toBe('hello');
  });
});

describe('transform arguments', () => {
  it.each([
    ['in single quotes', "replace('.', '_')", 'a_b'],
    ['without quotes', 'replace(., _)', 'a_b'],
    ['that are spaces', 'replace(".", " ")', 'a b'],
    ['holding a comma', 'replace(".", ", ")', 'a, b'],
    ['holding a pipe', 'replace(".", "|") | upper', 'A|B'],
    ['holding parentheses and braces', 'replace(".", "){}(")', 'a){}(b'],
    ['holding the other quote', `replace(".", "'")`, "a'b"],
  ])('may be %s', (_, transforms, expected) => {
    expect(render(`{{v | ${transforms}}}`, { v: 'a.b' })).toBe(expected);
  });
});

describe('chained transforms', () => {
  it('apply left to right', () => {
    expect(render('{{title | remove_spaces | lower}}', { title: 'My Service' })).toBe('myservice');
    expect(render('{{v | truncate(2) | pad_right(4, "-") | upper}}', { v: 'abc' })).toBe('AB--');
  });
});

describe('default', () => {
  it.each([
    ['no value', {}],
    ['an empty value', { opt: '' }],
    ['a value of spaces', { opt: '  ' }],
  ])('supplies the fallback for a variable with %s', (_, values: Record<string, string>) => {
    expect(render('{{opt | default("N/A")}}', values)).toBe('N/A');
  });

  it('passes the fallback on to the transforms after it', () => {
    expect(render('{{opt | default("none, yet") | upper}}', {})).toBe('NONE, YET');
  });

  it('supplies a value that earlier transforms emptied', () => {
    expect(render('{{v | replace("x", "") | default("-")}}', { v: 'xx' })).toBe('-');
  });

  it('may fill a blank variable with nothing', () => {
    expect(render('a{{opt | default("")}}b', {})).toBe('ab');
  });

  it('is only for the placeholders that ask for it', () => {
    expect(render('{{opt | default("N/A")}} {{opt | upper}}', {})).toBe('N/A {{opt | upper}}');
  });
});

describe('unknown transforms', () => {
  it.each(['{{svc | nonexistent}}', '{{svc | upper | nonexistent}}', '{{svc|nonexistent(1) | default("x")}}'])(
    'leave %s as written, and are named',
    (body) => {
      expect(render(body, { svc: 'api' })).toBe(body);
      expect(render(body, {})).toBe(body);
      expect(extractVariables(body)).toEqual(['svc']);
      expect(findUnknownTransforms(body)).toEqual(['nonexistent']);
    },
  );

  it('are each named once, in the order written', () => {
    expect(findUnknownTransforms('{{a | two}} {{b | upper | one}} {{c | two}}')).toEqual(['two', 'one']);
  });

  it('include a segment that is not written as a call', () => {
    expect(findUnknownTransforms('{{a | upper case}} {{b | truncate(3) x}}')).toEqual(['upper case', 'truncate(3) x']);
  });

  it.each(['constructor', 'toString', '__proto__'])('include %s, which every object has', (name) => {
    expect(findUnknownTransforms(`{{a | ${name}}}`)).toEqual([name]);
  });

  it('are not looked for in Mermaid fences', () => {
    expect(findUnknownTransforms('```mermaid\nA{{x | nonexistent}}\n```')).toEqual([]);
  });
});

describe('awkward calls', () => {
  it('keep an empty first argument in its place', () => {
    expect(render('{{v | pad_left(,"0")}} {{v | replace(,"x")}}', { v: 'ab' })).toBe('ab ab');
    expect(render('{{v | replace("a",)}}', { v: 'ab' })).toBe('b');
  });

  it.each(['replace("a") x ("b")', 'upper() lower()', 'replace(a(b), c)'])('flag %s, which is not one call', (call) => {
    expect(findUnknownTransforms(`{{v | ${call}}}`)).toEqual([call]);
  });
});
