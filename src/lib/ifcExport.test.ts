import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { buildIfcExport, buildHeaderSection } from './ifcExport';

// A real sample shipped with the app.
const fileText = readFileSync(
  resolve(__dirname, '../../public/testFiles/wall-with-opening-and-window.ifc'),
  'utf8',
);
const headerStart = fileText.indexOf('HEADER;');
const fullHeader = fileText
  .substring(headerStart, fileText.indexOf('ENDSEC;', headerStart) + 7)
  .trim();
const rawLines = (fileText.substring(fileText.indexOf('DATA;')).match(/#\d+\s*=[^;]*;/g) ?? [])
  .map((l) => l.replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' '));

// What the parser hands the IFC Browser: the header as an object, with
// fileDescription/fileName/fileSchema as nested objects, not strings.
const header = {
  fullHeader,
  fileDescription: { description: ['ViewDefinition [ReferenceView_V1.2]'], implementationLevel: '2;1' },
  fileName: { name: 'building_element_configuration_wall.ifc', timeStamp: '2011-12-12T22:18:35' },
  fileSchema: { schemaIdentifiers: ['IFC4'] },
};
const nodes = rawLines.map((line) => ({ properties: { _ifcStep: line } as Record<string, unknown> }));
const rebuild = () => '#0= IFCWRONG();';

describe('Copy All export', () => {
  it('keeps every entity line exactly as it was in the file', () => {
    const out = buildIfcExport(header, nodes, rebuild);
    expect(rawLines.length).toBe(127);
    for (const line of rawLines) expect(out).toContain(line);
    expect(out).not.toContain('IFCWRONG');
  });

  it('keeps the real header instead of printing [object Object]', () => {
    const out = buildIfcExport(header, nodes, rebuild);
    expect(out).not.toContain('[object Object]');
    expect(out).toContain(fullHeader);
    expect(out.match(/^HEADER;$/gm)).toHaveLength(1);
    expect(out.startsWith('ISO-10303-21;\nHEADER;')).toBe(true);
    expect(out.endsWith('ENDSEC;\nEND-ISO-10303-21;')).toBe(true);
  });

  it('falls back to a rebuilt line only when a node has no original line', () => {
    const out = buildIfcExport(header, [{ properties: {} }], rebuild);
    expect(out).toContain('#0= IFCWRONG();');
  });

  it('builds a valid header when the original one is missing', () => {
    const lines = buildHeaderSection({ fileDescription: { description: [] } });
    expect(lines.join('\n')).not.toContain('[object Object]');
    expect(lines[0]).toBe('HEADER;');
    expect(lines[lines.length - 1]).toBe('ENDSEC;');
  });
});
