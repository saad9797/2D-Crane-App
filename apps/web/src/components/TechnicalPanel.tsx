import { Box, Table, TableBody, TableCell, TableRow, Typography } from '@mui/material';
import type { TechRow } from '@crane/shared';
import { MONO } from '../theme';

/** The sheet's TECHNICAL DATA table, live. Hover a row to light up its input; click to jump to it. */
export function TechnicalPanel({ rows, onHoverField, onPickField, dimmed }: { rows: TechRow[]; onHoverField: (f: string | null) => void; onPickField: (f: string) => void; dimmed?: boolean }) {
  return (
    <Box sx={{ opacity: dimmed ? 0.55 : 1 }}>
      <Typography variant="body2" sx={{ mb: 1 }}>
        Same rows as on the sheet, bound to the same inputs. <b>TBC</b> means to be confirmed: nothing is invented. <b>*</b> marks an estimate.
      </Typography>
      <Table size="small" aria-label="Technical data" data-testid="technical-table">
        <TableBody>
          {rows.map((r) => (
            <TableRow
              key={r.label}
              hover={r.field !== null}
              tabIndex={r.field ? 0 : -1}
              onMouseEnter={() => onHoverField(r.field)}
              onMouseLeave={() => onHoverField(null)}
              onFocus={() => onHoverField(r.field)}
              onBlur={() => onHoverField(null)}
              onClick={() => r.field && onPickField(r.field)}
              onKeyDown={(e) => e.key === 'Enter' && r.field && onPickField(r.field)}
              sx={{ cursor: r.field ? 'pointer' : 'default' }}
            >
              <TableCell sx={{ fontSize: '0.75rem', letterSpacing: '0.02em', py: 0.75 }}>{r.label}</TableCell>
              <TableCell sx={{ fontFamily: MONO, fontWeight: 650, fontStyle: r.estimate ? 'italic' : 'normal', py: 0.75 }}>{r.value}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
}
