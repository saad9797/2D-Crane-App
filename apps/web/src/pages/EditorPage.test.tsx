import { DEFAULT_INPUTS } from '@crane/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { tokenStore, type Design } from '../api/client';
import { createFakeApi } from '../test/fakeApi';
import { renderEditorAt } from '../test/render';

const spanField = (): HTMLInputElement => within(document.getElementById('field-spanM') as HTMLElement).getByRole('textbox') as HTMLInputElement;
const nameField = (): HTMLInputElement => screen.getByRole('textbox', { name: 'Design name' }) as HTMLInputElement;

const stored = (over: Partial<Design> = {}): Design => ({
  id: 'seed1', name: 'Seeded crane', notes: 'hello', craneType: 'single-girder', capacityT: 10, spanM: 25, inputs: { ...DEFAULT_INPUTS }, schemaVersion: 2,
  version: 1, createdAt: '2026-01-01T10:00:00.000Z', updatedAt: '2026-01-01T10:00:00.000Z', ...over,
});

beforeEach(() => {
  tokenStore.set('test-token');
});

describe('editor: create, save, reopen, edit, save', () => {
  it('walks the whole journey against the (fake) API', async () => {
    const api = createFakeApi();
    api.install();
    const user = userEvent.setup();

    // 1. a new design opens as the reference sheet and nothing needs saving yet
    const first = renderEditorAt('/design/new');
    expect(await screen.findByTestId('drawing-sheet')).toBeInTheDocument();
    expect(nameField().value).toBe('Untitled crane');
    expect(spanField().value).toBe('25');
    expect(screen.getByTestId('saved-chip')).toHaveTextContent('Not saved yet');

    // 2. adjust inputs and name: it becomes dirty
    fireEvent.change(spanField(), { target: { value: '21' } });
    fireEvent.change(nameField(), { target: { value: 'Paint shop crane' } });
    expect(screen.getByTestId('dirty-chip')).toBeInTheDocument();

    // 3. save: POST with the validated inputs, URL moves to the new id, chip says saved v1
    await user.click(screen.getByTestId('save-button'));
    await waitFor(() => expect(first.router.state.location.pathname).toBe('/design/d1'));
    expect(api.calls.find((c) => c.method === 'POST' && c.path === '/designs')?.body).toMatchObject({ name: 'Paint shop crane', inputs: { spanM: 21, capacityT: 10 } });
    expect(await screen.findByTestId('saved-chip')).toHaveTextContent('Saved v1');
    expect(screen.queryByTestId('dirty-chip')).not.toBeInTheDocument();
    first.unmount();

    // 4. reopen from the server: values come back
    renderEditorAt('/design/d1');
    await waitFor(() => expect(nameField().value).toBe('Paint shop crane'));
    expect(spanField().value).toBe('21');

    // 5. edit and save again: the PUT carries the version it last saw, the version goes up
    fireEvent.change(spanField(), { target: { value: '22.5' } });
    await user.click(screen.getByTestId('save-button'));
    await waitFor(() => expect(screen.getByTestId('saved-chip')).toHaveTextContent('Saved v2'));
    expect(api.calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ expectedVersion: 1, inputs: { spanM: 22.5 } });
    expect(api.designs.get('d1')?.inputs.spanM).toBe(22.5);
  });

  it('does not send invalid inputs: it points at the field instead', async () => {
    const api = createFakeApi();
    api.install();
    const user = userEvent.setup();
    renderEditorAt('/design/new');
    await screen.findByTestId('drawing-sheet');
    fireEvent.change(spanField(), { target: { value: '99' } });
    await user.click(screen.getByTestId('save-button'));
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    expect(await screen.findByText(/Fix the highlighted inputs before saving/)).toBeVisible();
    expect(screen.getByTestId('issues-errors')).toHaveTextContent('Span must be at most 31.5 m');
    expect(screen.getByTestId('export-button')).toBeDisabled();
  });

  it('keeps showing the last good drawing (dimmed) while inputs are invalid', async () => {
    createFakeApi().install();
    renderEditorAt('/design/new');
    expect(await screen.findByTestId('drawing-sheet')).toBeInTheDocument();
    fireEvent.change(spanField(), { target: { value: '99' } });
    expect(await screen.findByText(/Showing the last valid drawing/)).toBeVisible();
    expect(screen.getByTestId('drawing-sheet').querySelector('svg')).not.toBeNull();
  });
});

describe('editor: undo, redo, description prefill, checks', () => {
  it('undo and redo step through edits', async () => {
    createFakeApi().install();
    const user = userEvent.setup();
    renderEditorAt('/design/new');
    await screen.findByTestId('drawing-sheet');
    fireEvent.change(spanField(), { target: { value: '20' } });
    await waitFor(() => expect(spanField().value).toBe('20'));
    await new Promise((r) => setTimeout(r, 650)); // the step is recorded after 500 ms of quiet
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(spanField().value).toBe('25'));
    await user.click(screen.getByRole('button', { name: 'Redo' }));
    await waitFor(() => expect(spanField().value).toBe('20'));
  });

  it('"Describe your crane" fills fields, marks them, and flags guesses as assumed', async () => {
    createFakeApi().install();
    const user = userEvent.setup();
    renderEditorAt('/design/new');
    await screen.findByTestId('drawing-sheet');
    const box = within(screen.getByTestId('describe-crane'));
    await user.click(box.getByRole('button', { name: /Describe your crane/ }));
    await user.type(box.getByRole('textbox'), 'heavy use 12.5 tonne crane, 20 m span');
    await user.click(box.getByRole('button', { name: 'Fill the form' }));
    await waitFor(() => expect(spanField().value).toBe('20'));
    expect(await screen.findByText(/3 fields filled, 1 assumed\. Please review/)).toBeVisible();
    expect(within(document.getElementById('field-spanM') as HTMLElement).getByText('From your description')).toBeVisible();
    expect(within(document.getElementById('field-dutyGroup') as HTMLElement).getByText('Assumed')).toBeVisible();
    expect(screen.getByTestId('dirty-chip')).toBeInTheDocument();
  });

  it('the Checks tab lists the checks with badges, a Why? explanation and the disclaimer', async () => {
    createFakeApi().install();
    const user = userEvent.setup();
    renderEditorAt('/design/new');
    await screen.findByTestId('drawing-sheet');
    await user.click(screen.getByRole('tab', { name: /Checks/ }));
    const stiffness = within(await screen.findByTestId('check-required-stiffness'));
    expect(stiffness.getByText('INFO')).toBeVisible();
    expect(stiffness.getByText('Rule of thumb')).toBeVisible();
    await user.click(stiffness.getByRole('button', { name: 'Why?' }));
    expect(await stiffness.findByText(/Midspan deflection is P·L³/)).toBeVisible();
    expect(within(screen.getByTestId('check-consider-double')).getByText('PASS')).toBeVisible();
    expect(screen.getByTestId('checks-footer')).toHaveTextContent('Preliminary sizing aid. Not a certified design.');
  });

  it('the Data tab shows the technical-data rows, with TBC for anything left empty', async () => {
    createFakeApi().install();
    const user = userEvent.setup();
    renderEditorAt('/design/new');
    await screen.findByTestId('drawing-sheet');
    await user.click(screen.getByRole('tab', { name: 'Data' }));
    const table = within(await screen.findByTestId('technical-table'));
    expect(table.getByText('6/1 m/min 2-SPEED')).toBeVisible();
    expect(table.getAllByText('M5 (FEM 2m)')).toHaveLength(2);
    await user.click(screen.getByRole('tab', { name: /Inputs/ }));
    await user.click(screen.getByRole('button', { name: 'Hoist and trolley' }));
    await user.clear(within(document.getElementById('field-craneWeightT') as HTMLElement).getByRole('textbox'));
    await user.click(screen.getByRole('tab', { name: 'Data' }));
    const weight = (await screen.findByTestId('technical-table')).querySelector('tr:nth-of-type(8)') as HTMLElement;
    expect(within(weight).getByText('TBC')).toBeVisible();
  });
});

describe('editor: versions, conflicts and safety', () => {
  it('Versions lists the history and restores an old one as the newest version', async () => {
    const api = createFakeApi([stored({ version: 2 })]);
    api.install();
    const user = userEvent.setup();
    renderEditorAt('/design/seed1');
    await waitFor(() => expect(nameField().value).toBe('Seeded crane'));
    await user.click(screen.getByTestId('versions-button'));
    const dialog = await screen.findByRole('dialog', { name: 'Versions' });
    expect(await within(dialog).findByTestId('version-2')).toHaveTextContent('Current');
    await user.click(within(dialog).getByTestId('version-1'));
    await user.click(within(dialog).getByTestId('restore-version'));
    await waitFor(() => expect(screen.getByTestId('saved-chip')).toHaveTextContent('Saved v3'));
    expect(api.calls.find((c) => c.path.endsWith('/restore'))?.body).toEqual({ expectedVersion: 2 });
  });

  it('a new design has no history yet: the Versions button is disabled', async () => {
    createFakeApi().install();
    renderEditorAt('/design/new');
    await screen.findByTestId('drawing-sheet');
    expect(screen.getByTestId('versions-button')).toBeDisabled();
  });

  it('offers three ways out of a version conflict and can save mine as the newest', async () => {
    const api = createFakeApi([stored()]);
    api.install();
    const user = userEvent.setup();
    renderEditorAt('/design/seed1');
    await waitFor(() => expect(nameField().value).toBe('Seeded crane'));
    await user.clear(nameField());
    await user.type(nameField(), 'My edit');
    api.conflictNext = stored({ name: 'Edited elsewhere', version: 2 });
    await user.click(screen.getByTestId('save-button'));

    const dialog = await screen.findByRole('dialog', { name: /changed elsewhere/i });
    expect(within(dialog).getByText(/Version 2 was saved/)).toBeVisible();
    expect(within(dialog).getByRole('button', { name: /Load the newer version/ })).toBeVisible();
    expect(within(dialog).getByRole('button', { name: /Save mine as a copy/ })).toBeVisible();

    await user.click(within(dialog).getByRole('button', { name: /Save mine as the newest/ }));
    await waitFor(() => expect(screen.getByTestId('saved-chip')).toHaveTextContent('Saved v3'));
    expect(api.designs.get('seed1')?.name).toBe('My edit');
    expect(api.calls.filter((c) => c.method === 'PUT').at(-1)?.body).toMatchObject({ expectedVersion: 2 });
  });

  it('"Load the newer version" replaces my edits with the server copy', async () => {
    const api = createFakeApi([stored()]);
    api.install();
    const user = userEvent.setup();
    renderEditorAt('/design/seed1');
    await waitFor(() => expect(nameField().value).toBe('Seeded crane'));
    await user.type(nameField(), ' (mine)');
    api.conflictNext = stored({ name: 'Newer on server', version: 2 });
    await user.click(screen.getByTestId('save-button'));
    await user.click(await screen.findByRole('button', { name: /Load the newer version/ }));
    await waitFor(() => expect(nameField().value).toBe('Newer on server'));
    expect(screen.getByTestId('saved-chip')).toHaveTextContent('Saved v2');
  });

  it('warns before leaving with unsaved changes and lets you stay', async () => {
    createFakeApi([stored()]).install();
    const user = userEvent.setup();
    const { router } = renderEditorAt('/design/seed1');
    await waitFor(() => expect(nameField().value).toBe('Seeded crane'));
    await user.type(nameField(), '!');
    void router.navigate('/');
    const dialog = await screen.findByRole('dialog', { name: /Leave without saving/ });
    await user.click(within(dialog).getByRole('button', { name: /Stay and keep editing/ }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Leave without saving/ })).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe('/design/seed1');
    expect(nameField().value).toBe('Seeded crane!');
  });

  it('restores an unsaved draft after a reload', async () => {
    createFakeApi([stored()]).install();
    const user = userEvent.setup();
    const first = renderEditorAt('/design/seed1');
    await waitFor(() => expect(nameField().value).toBe('Seeded crane'));
    await user.type(nameField(), ' v2');
    await waitFor(() => expect(sessionStorage.getItem('crane.draft.seed1')).toContain('Seeded crane v2'));
    first.unmount();
    renderEditorAt('/design/seed1');
    await waitFor(() => expect(nameField().value).toBe('Seeded crane v2'));
    expect(screen.getByTestId('dirty-chip')).toBeInTheDocument();
    expect(screen.getByText(/Restored your unsaved changes/)).toBeVisible();
  });

  it('shows a clear message for a design that does not exist', async () => {
    createFakeApi().install();
    renderEditorAt('/design/nope');
    expect(await screen.findByText(/does not exist/)).toBeVisible();
    expect(screen.getByRole('link', { name: /Back to my designs/ })).toBeVisible();
  });
});
