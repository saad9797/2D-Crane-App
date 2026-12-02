import CheckCircleOutline from '@mui/icons-material/CheckCircleOutline';
import ErrorOutline from '@mui/icons-material/ErrorOutline';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import WarningAmber from '@mui/icons-material/WarningAmber';
import { Box, Button, Chip, Collapse, Link, Paper, Stack, Typography } from '@mui/material';
import { CHECKS_FOOTER, type CheckResult, type CheckStatus } from '@crane/shared';
import { useState, type ReactElement } from 'react';

const STATUS: Record<CheckStatus, { label: string; icon: ReactElement; color: 'success' | 'warning' | 'error' | 'info' }> = {
  pass: { label: 'PASS', icon: <CheckCircleOutline fontSize="small" />, color: 'success' },
  warn: { label: 'WARNING', icon: <WarningAmber fontSize="small" />, color: 'warning' },
  fail: { label: 'FAIL', icon: <ErrorOutline fontSize="small" />, color: 'error' },
  info: { label: 'INFO', icon: <InfoOutlined fontSize="small" />, color: 'info' },
};

function CheckCard({ c }: { c: CheckResult }) {
  const [open, setOpen] = useState(false);
  const st = STATUS[c.status];
  return (
    <Paper variant="outlined" sx={{ p: 1.5 }} data-testid={`check-${c.id}`}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Chip size="small" icon={st.icon} label={st.label} color={st.color} variant="outlined" sx={{ fontWeight: 700 }} />
        <Typography variant="body2" sx={{ fontWeight: 650, flex: '1 1 140px' }}>
          {c.label}
        </Typography>
        <Chip size="small" label={c.badge} variant="outlined" sx={{ height: 20, fontSize: '0.68rem', ...(c.badge === 'Estimate' || c.badge === 'Rule of thumb' ? { borderStyle: 'dashed' } : {}) }} />
      </Stack>
      <Typography variant="body2" sx={{ mt: 0.75, fontWeight: 600, overflowWrap: 'anywhere' }}>
        {c.value}
      </Typography>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.25 }}>
        {c.basis}
      </Typography>
      <Button size="small" onClick={() => setOpen((o) => !o)} aria-expanded={open} sx={{ mt: 0.5, px: 0.5 }}>
        {open ? 'Hide why' : 'Why?'}
      </Button>
      <Collapse in={open} unmountOnExit>
        <Typography variant="body2" sx={{ mb: 1 }}>
          {c.why}
        </Typography>
        <Typography variant="caption" sx={{ fontWeight: 700 }}>
          Assumptions
        </Typography>
        <Box component="ul" sx={{ m: 0, pl: 2.5, fontSize: '0.8rem' }}>
          {c.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </Box>
        <Typography variant="caption" component="div" sx={{ mt: 0.5 }}>
          Source:{' '}
          <Link href={c.source.url} target="_blank" rel="noreferrer noopener">
            {c.source.name}
          </Link>
        </Typography>
      </Collapse>
    </Paper>
  );
}

/** Preliminary sizing aid: results with their basis, badge, assumptions and a plain-language reason. Never a certification. */
export function ChecksPanel({ checks, dimmed }: { checks: CheckResult[]; dimmed?: boolean }) {
  return (
    <Stack spacing={1.25} sx={{ opacity: dimmed ? 0.55 : 1 }}>
      <Typography variant="body2">
        Each check says how it was worked out and how sure it is. A check that cannot be made shows <b>INFO</b>, never a green tick.
      </Typography>
      {checks.map((c) => (
        <CheckCard key={c.id} c={c} />
      ))}
      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }} data-testid="checks-footer">
        {CHECKS_FOOTER}
      </Typography>
    </Stack>
  );
}
