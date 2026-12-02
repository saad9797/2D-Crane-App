import ExpandMore from '@mui/icons-material/ExpandMore';
import { Accordion, AccordionDetails, AccordionSummary, Button, Stack, TextField, Typography } from '@mui/material';
import type { ParseOutcome } from '@crane/shared';
import { useState } from 'react';
import { api, ApiProblem } from '../api/client';

/** Optional natural-language prefill. A deterministic parser proposes values; the form (and server) still validate every one. */
export function DescribeCrane({ onApply, onError }: { onApply: (o: ParseOutcome) => void; onError: (m: string) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (): Promise<void> => {
    setBusy(true);
    try {
      onApply(await api.parseDescription(text));
    } catch (e) {
      onError(e instanceof ApiProblem ? (e.issues[0]?.message ?? e.message) : 'Could not read the description.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Accordion disableGutters variant="outlined" square sx={{ '&:before': { display: 'none' } }} data-testid="describe-crane">
      <AccordionSummary expandIcon={<ExpandMore />}>
        <Typography variant="subtitle2" component="h3">
          Describe your crane (optional)
        </Typography>
      </AccordionSummary>
      <AccordionDetails>
        <Stack spacing={1.5}>
          <TextField
            label="In a sentence"
            placeholder="e.g. 10 tonne crane, 25 m span, 7.9 m lift, FEM A5"
            value={text}
            onChange={(e) => setText(e.target.value)}
            multiline
            minRows={2}
            fullWidth
            inputProps={{ maxLength: 500 }}
            helperText="Capacity, span, lift, group, voltage and similar words are picked out. Anything guessed is marked Assumed. Nothing is saved until you check it."
          />
          <Button variant="outlined" onClick={() => void submit()} disabled={busy || text.trim() === ''}>
            {busy ? 'Reading…' : 'Fill the form'}
          </Button>
        </Stack>
      </AccordionDetails>
    </Accordion>
  );
}
