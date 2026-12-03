import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {focusManager, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter, Route, Routes, useNavigate} from 'react-router-dom';
import {BabyJournalSettings} from './baby-journal-settings';
import {createDeviceQueryClient} from '../query/client';
import {applyBabyJournalUpdates, babyJournalKey} from '../query/babyJournal';
import {getBabyJournal, updateBabyJournal} from '../firestore/repositories/journals';
import {normalizeBabyJournal} from '../baby-journal';
import {FlexPayzThemeProvider} from '../theme';

jest.mock('../Pages/login-page', () => ({notify: jest.fn()}));
jest.mock('../firestore/repositories/journals', () => ({getBabyJournal: jest.fn(), updateBabyJournal: jest.fn()}));
jest.mock('./adult-journal-settings', () => ({defaultMultipleInvestigations: {}}));
jest.mock('./profile-upload', () => ({ProfileUpload: () => null}));
jest.mock('./journal-file-upload', () => ({JournalFileUpload: ({onChange, label}: any) => <button onClick={() => onChange([{name: 'record.pdf', url: 'https://files.example/record.pdf'}])}>{label} upload</button>}));
const journal = normalizeBabyJournal({name: 'Luna', biography: 'Original', mother: {name: 'Jane', bloodType: 'A'}});
let client: ReturnType<typeof createDeviceQueryClient>;
function Navigation() {
    const navigate = useNavigate();
    return <button onClick={() => navigate('/manage-device/baby-journal?product_id=p2')}>Switch device</button>;
}
function editor(cached = true, entry = '/manage-device/baby-journal?product_id=p1') {
    if (cached) client.setQueryData(babyJournalKey('p1'), journal);
    return render(<QueryClientProvider client={client}><FlexPayzThemeProvider><MemoryRouter initialEntries={[entry]}>
        <Navigation/><Routes><Route path="/manage-device/baby-journal" element={<BabyJournalSettings/>}/>
        <Route path="/manage-device" element={<h1>Device workspace</h1>}/></Routes>
    </MemoryRouter></FlexPayzThemeProvider></QueryClientProvider>);
}
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});
const save = () => fireEvent.click(screen.getByRole('button', {name: /Save journal/}));
const health = () => fireEvent.click(screen.getByRole('tab', {name: /Health/}));
async function refresh() {
    await act(async () => {
        await client.invalidateQueries({queryKey: babyJournalKey('p1'), refetchType: 'none'});
        focusManager.setFocused(false);
        focusManager.setFocused(true);
    });
}
beforeEach(() => {
    jest.resetAllMocks(); client = createDeviceQueryClient();
    (getBabyJournal as jest.Mock).mockResolvedValue(journal);
    (updateBabyJournal as jest.Mock).mockResolvedValue(undefined);
});
afterEach(() => {client.clear(); focusManager.setFocused(undefined);});

it('reuses cached data and keeps it when navigating back', async () => {
    editor();
    expect(screen.getByLabelText('Full name')).toHaveValue('Luna');
    expect(getBabyJournal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Back to device workspace'}));
    await screen.findByText('Device workspace');
    expect(client.getQueryData(babyJournalKey('p1'))).toEqual(journal);
});
it('retries initial errors without exposing an empty editable journal', async () => {
    (getBabyJournal as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    editor(false);
    await screen.findByText(/Baby Journal unavailable/);
    expect(screen.queryByLabelText('Full name')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    expect(await screen.findByLabelText('Full name')).toHaveValue('Luna');
});
it('does not fetch without a product ID and preserves empty legacy journals', async () => {
    const view = editor(false, '/manage-device/baby-journal');
    await screen.findByText('Device not found');
    expect(getBabyJournal).not.toHaveBeenCalled();
    view.unmount();
    (getBabyJournal as jest.Mock).mockResolvedValue(normalizeBabyJournal({}));
    editor(false);
    expect(await screen.findByLabelText('Full name')).toHaveValue('');
});
it('merges clean fields on focus while keeping local empty drafts', async () => {
    editor(); change('Full name', '');
    (getBabyJournal as jest.Mock).mockResolvedValue({...journal, name: 'Remote', biography: 'Remote biography'});
    await refresh();
    await waitFor(() => expect(screen.getByLabelText('Biography')).toHaveValue('Remote biography'));
    expect(screen.getByLabelText('Full name')).toHaveValue('');
    save();
    await waitFor(() => expect(updateBabyJournal).toHaveBeenCalledWith('p1', {name: ''}));
    await waitFor(() => expect(client.getQueryData(babyJournalKey('p1'))).toEqual({...journal, name: '', biography: 'Remote biography'}));
});
it('merges nested parent fields and writes only the edited path', async () => {
    editor(); health();
    fireEvent.change(screen.getAllByLabelText('Name')[0], {target: {value: 'Local mother'}});
    (getBabyJournal as jest.Mock).mockResolvedValue({...journal, mother: {...journal.mother, bloodType: 'B'}});
    await refresh();
    await waitFor(() => expect(screen.getAllByLabelText('Blood type')[0]).toHaveValue('B'));
    expect(screen.getAllByLabelText('Name')[0]).toHaveValue('Local mother');
    save();
    await waitFor(() => expect(updateBabyJournal).toHaveBeenCalledWith('p1', {'mother.name': 'Local mother'}));
    await waitFor(() => expect(client.getQueryData(babyJournalKey('p1'))).toEqual({...journal, mother: {...journal.mother, name: 'Local mother', bloodType: 'B'}}));
});
it('retains failed drafts for manual retry and background errors keep the workspace mounted', async () => {
    editor(); change('Full name', 'New name');
    (getBabyJournal as jest.Mock).mockRejectedValue(new Error('offline'));
    await refresh(); await screen.findByText(/Could not refresh the journal/);
    expect(screen.getByLabelText('Full name')).toHaveValue('New name');
    (updateBabyJournal as jest.Mock).mockRejectedValueOnce(new Error('denied'));
    save(); await screen.findAllByText('Save failed. Your changes are still here.');
    expect(client.getQueryData(babyJournalKey('p1'))).toEqual(journal);
    save();
    await waitFor(() => expect(client.getQueryData(babyJournalKey('p1'))).toEqual({...journal, name: 'New name'}));
});
it('retains edits and reverts made during saving even when focus refreshes', async () => {
    let resolve!: () => void;
    (updateBabyJournal as jest.Mock).mockReturnValueOnce(new Promise<void>((done) => {resolve = done;}));
    editor(); change('Full name', 'Submitted'); save();
    await waitFor(() => expect(updateBabyJournal).toHaveBeenCalledTimes(1));
    change('Full name', 'Luna'); change('Biography', 'Typed while saving');
    (getBabyJournal as jest.Mock).mockResolvedValue({...journal, name: 'Remote', gender: 'Female'});
    await refresh();
    expect(screen.getByLabelText('Full name')).toHaveValue('Luna');
    await act(async () => {resolve();});
    await waitFor(() => expect(screen.getByRole('button', {name: /Save journal/})).toBeEnabled());
    expect(screen.getByLabelText('Full name')).toHaveValue('Luna');
    expect(screen.getByLabelText('Biography')).toHaveValue('Typed while saving');
    save();
    await waitFor(() => expect(updateBabyJournal).toHaveBeenLastCalledWith('p1', {name: 'Luna', biography: 'Typed while saving'}));
});
it('keeps uploaded document references as drafts until explicit save', async () => {
    editor(); health();
    fireEvent.click(screen.getByRole('button', {name: 'Medical record upload'}));
    await refresh();
    expect(updateBabyJournal).not.toHaveBeenCalled(); save();
    await waitFor(() => expect(updateBabyJournal).toHaveBeenCalledWith('p1', {medicalRecords: [{name: 'record.pdf', url: 'https://files.example/record.pdf'}]}));
});
it('resets drafts when the product ID changes', async () => {
    editor(); change('Full name', 'Unsaved');
    client.setQueryData(babyJournalKey('p2'), {...journal, name: 'Second child'});
    fireEvent.click(screen.getByRole('button', {name: 'Switch device'}));
    expect(await screen.findByLabelText('Full name')).toHaveValue('Second child');
    expect(updateBabyJournal).not.toHaveBeenCalled();
});
it('applies dated and array updates without mutating the cached source', () => {
    const updated = applyBabyJournalUpdates(journal, {'mother.name': 'New', 'vaccines.2026-12-03.description': 'Record', medicalRecords: []});
    expect(journal.mother.name).toBe('Jane');
    expect(journal.vaccines).toEqual({});
    expect(updated.vaccines['2026-12-03'].description).toBe('Record');
});

it('cancels late focus reads so they cannot overwrite a confirmed save', async () => {
    let resolveRead!: (value: typeof journal) => void;
    let resolveSave!: () => void;
    (updateBabyJournal as jest.Mock).mockReturnValueOnce(new Promise<void>((done) => {resolveSave = done;}));
    editor(); change('Full name', 'Saved name'); save();
    await waitFor(() => expect(updateBabyJournal).toHaveBeenCalledTimes(1));
    (getBabyJournal as jest.Mock).mockReturnValueOnce(new Promise((done) => {resolveRead = done;}));
    await refresh();
    await waitFor(() => expect(getBabyJournal).toHaveBeenCalledTimes(1));
    await act(async () => {resolveSave();});
    await waitFor(() => expect(client.getQueryData(babyJournalKey('p1'))).toEqual({...journal, name: 'Saved name'}));
    await act(async () => {resolveRead({...journal, name: 'Outdated'});});
    expect(client.getQueryData(babyJournalKey('p1'))).toEqual({...journal, name: 'Saved name'});
    expect(screen.getByLabelText('Full name')).toHaveValue('Saved name');
    expect(screen.getByRole('button', {name: /Save journal/})).toBeDisabled();
});
