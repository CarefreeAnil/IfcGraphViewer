// Builds the text for the IFC Browser's "Copy All" button.
//
// The copy should be the file the user loaded, line for line. Each node keeps its
// original STEP line in properties._ifcStep, and the parser keeps the original
// HEADER section in ifcHeader.fullHeader, so both are reused as-is. Rebuilding
// lines from parsed properties loses references, names and types.

export interface ExportHeader {
  fullHeader?: string;
  [key: string]: unknown;
}

export interface ExportNode {
  properties: Record<string, unknown>;
}

function asText(value: unknown, fallback: string): string {
  return typeof value === 'string' && value ? value : fallback;
}

// Returns the HEADER ... ENDSEC; block, without the ISO-10303-21; line.
export function buildHeaderSection(header: ExportHeader | undefined): string[] {
  const full = header?.fullHeader?.trim();
  if (full && /^HEADER;/i.test(full) && /ENDSEC;$/i.test(full)) {
    return full.split(/\r?\n/);
  }
  const desc = asText(header?.fileDescription, 'ViewDefinition [CoordinationView]');
  const name = asText(header?.fileName, 'exported.ifc');
  const schema = asText(header?.fileSchema, 'IFC2X3');
  const time = asText(header?.timeStamp, '');
  return [
    'HEADER;',
    `FILE_DESCRIPTION(('${desc}'),'2;1');`,
    `FILE_NAME('${name}','${time}','','','','','');`,
    `FILE_SCHEMA(('${schema}'));`,
    'ENDSEC;',
  ];
}

export function buildIfcExport<N extends ExportNode>(
  header: ExportHeader | undefined,
  nodes: N[],
  rebuildLine: (node: N) => string,
): string {
  const lines: string[] = ['ISO-10303-21;', ...buildHeaderSection(header), '', 'DATA;'];
  for (const node of nodes) {
    const raw = node.properties._ifcStep;
    lines.push(typeof raw === 'string' && raw ? raw : rebuildLine(node));
  }
  lines.push('ENDSEC;', 'END-ISO-10303-21;');
  return lines.join('\n');
}
