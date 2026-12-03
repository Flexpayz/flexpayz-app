import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {focusManager, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter, Route, Routes, useNavigate} from 'react-router-dom';
import {AdultJournalWorkspace} from './adult-journal-workspace';
import {createDeviceQueryClient} from '../query/client';
import {adultJournalKey} from '../query/adultJournal';
import {getAdultJournal, updateAdultJournal} from '../firestore/repositories/journals';
import {normalizeAdultJournal} from '../adult-journal';
import {FlexPayzThemeProvider} from '../theme';

jest.mock('../Pages/login-page', () => ({notify: jest.fn()}));
jest.mock('../firestore/repositories/journals', () => ({getAdultJournal: jest.fn(), updateAdultJournal: jest.fn()}));
jest.mock('./adult-journal-settings', () => ({defaultMultipleInvestigations: {}}));
jest.mock('./profile-upload', () => ({ProfileUpload: () => null}));
jest.mock('./journal-file-upload', () => ({JournalFileUpload: ({onChange, label}: any) => <button onClick={() => onChange([{name: 'record.pdf', url: 'https://files.example/record.pdf'}])}>{label} upload</button>}));
const journal = normalizeAdultJournal({name: 'Luna', address: 'Original', personalIdNumber: '123456789', vitalSigns: {'2026-12-03': {pulse: '60', bloodPressure: '120/80'}}});
let client: ReturnType<typeof createDeviceQueryClient>;
function Navigation() {
    const navigate = useNavigate();
    return <button onClick={() => navigate('/manage-device/adult-journal?product_id=p2')}>Switch device</button>;
}
function editor(cached = true, entry = '/manage-device/adult-journal?product_id=p1') {
    if (cached) client.setQueryData(adultJournalKey('p1'), journal);
    return render(<QueryClientProvider client={client}><FlexPayzThemeProvider><MemoryRouter initialEntries={[entry]}>
        <Navigation/><Routes><Route path="/manage-device/adult-journal" element={<AdultJournalWorkspace/>}/>
        <Route path="/manage-device" element={<h1>Device workspace</h1>}/></Routes>
    </MemoryRouter></FlexPayzThemeProvider></QueryClientProvider>);
}
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});
const save = () => fireEvent.click(screen.getByRole('button', {name: /Save journal/}));
const health = () => fireEvent.click(screen.getByRole('tab', {name: /Health/}));
async function refresh() {
    await act(async () => {
        await client.invalidateQueries({queryKey: adultJournalKey('p1'), refetchType: 'none'});
        focusManager.setFocused(false);
        focusManager.setFocused(true);
    });
}
beforeEach(() => {
    jest.resetAllMocks(); client = createDeviceQueryClient();
    (getAdultJournal as jest.Mock).mockResolvedValue(journal);
    (updateAdultJournal as jest.Mock).mockResolvedValue(undefined);
});
afterEach(() => {client.clear(); focusManager.setFocused(undefined);});

it('reuses cached data and keeps it when navigating back', async () => {
    editor();
    expect(screen.getByLabelText('Full name')).toHaveValue('Luna');
    expect(getAdultJournal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Back to device workspace'}));
    await screen.findByText('Device workspace');
    expect(client.getQueryData(adultJournalKey('p1'))).toEqual(journal);
});
it('retries initial errors without exposing an empty editable journal', async () => {
    (getAdultJournal as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    editor(false);
    await screen.findByText(/Adult Journal unavailable/);
    expect(screen.queryByLabelText('Full name')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    expect(await screen.findByLabelText('Full name')).toHaveValue('Luna');
});
it('does not fetch without a product ID and preserves empty legacy journals', async () => {
    const view = editor(false, '/manage-device/adult-journal');
    await screen.findByText('Device not found');
    expect(getAdultJournal).not.toHaveBeenCalled();
    view.unmount();
    (getAdultJournal as jest.Mock).mockResolvedValue(normalizeAdultJournal({}));
    editor(false);
    expect(await screen.findByLabelText('Full name')).toHaveValue('');
});
it('merges clean fields on focus while keeping local empty drafts', async () => {
    editor(); change('Full name', '');
    (getAdultJournal as jest.Mock).mockResolvedValue({...journal, name: 'Remote', address: 'Remote address'});
    await refresh();
    await waitFor(() => expect(screen.getByLabelText('Address')).toHaveValue('Remote address'));
    expect(screen.getByLabelText('Full name')).toHaveValue('');
    save();
    await waitFor(() => expect(updateAdultJournal).toHaveBeenCalledWith('p1', {name: ''}));
    await waitFor(() => expect(client.getQueryData(adultJournalKey('p1'))).toEqual({...journal, name: '', address: 'Remote address'}));
});
it('merges clean dated vital fields and writes only the edited path', async () => {
    editor(); health(); change('Pulse', '70');
    const remote = {...journal, vitalSigns: {'2026-12-03': {...journal.vitalSigns['2026-12-03'], temperature: '37'}}};
    (getAdultJournal as jest.Mock).mockResolvedValue(remote);
    await refresh();
    await waitFor(() => expect(screen.getByLabelText('Temperature')).toHaveValue('37'));
    expect(screen.getByLabelText('Pulse')).toHaveValue('70'); save();
    await waitFor(() => expect(updateAdultJournal).toHaveBeenCalledWith('p1', {'vitalSigns.2026-12-03.pulse': '70'}));
    await waitFor(() => expect(client.getQueryData(adultJournalKey('p1'))).toEqual({...remote, vitalSigns: {'2026-12-03': {...remote.vitalSigns['2026-12-03'], pulse: '70'}}}));
});
it('retains failed drafts for manual retry and background errors keep the workspace mounted', async () => {
    editor(); change('Full name', 'New name');
    (getAdultJournal as jest.Mock).mockRejectedValue(new Error('offline'));
    await refresh(); await screen.findByText(/Could not refresh the journal/);
    expect(screen.getByLabelText('Full name')).toHaveValue('New name');
    (updateAdultJournal as jest.Mock).mockRejectedValueOnce(new Error('denied'));
    save(); await screen.findAllByText('Save failed. Your changes are still here.');
    expect(client.getQueryData(adultJournalKey('p1'))).toEqual(journal);
    save();
    await waitFor(() => expect(client.getQueryData(adultJournalKey('p1'))).toEqual({...journal, name: 'New name'}));
});
it('retains edits and reverts made during saving even when focus refreshes', async () => {
    let resolve!: () => void;
    (updateAdultJournal as jest.Mock).mockReturnValueOnce(new Promise<void>((done) => {resolve = done;}));
    editor(); change('Full name', 'Submitted'); save();
    await waitFor(() => expect(updateAdultJournal).toHaveBeenCalledTimes(1));
    change('Full name', 'Luna'); change('Address', 'Typed while saving');
    (getAdultJournal as jest.Mock).mockResolvedValue({...journal, name: 'Remote', gender: 'Female'});
    await refresh();
    expect(screen.getByLabelText('Full name')).toHaveValue('Luna');
    await act(async () => {resolve();});
    await waitFor(() => expect(screen.getByRole('button', {name: /Save journal/})).toBeEnabled());
    expect(screen.getByLabelText('Full name')).toHaveValue('Luna');
    expect(screen.getByLabelText('Address')).toHaveValue('Typed while saving');
    save();
    await waitFor(() => expect(updateAdultJournal).toHaveBeenLastCalledWith('p1', {name: 'Luna', address: 'Typed while saving'}));
});
it('keeps uploaded document references as drafts until explicit save', async () => {
    editor(); health();
    fireEvent.click(screen.getByRole('button', {name: 'European Health Card upload'}));
    await refresh();
    expect(updateAdultJournal).not.toHaveBeenCalled(); save();
    await waitFor(() => expect(updateAdultJournal).toHaveBeenCalledWith('p1', {europeanHealthCard: [{name: 'record.pdf', url: 'https://files.example/record.pdf'}]}));
});
it('resets drafts when the product ID changes', async () => {
    editor(); change('Full name', 'Unsaved');
    client.setQueryData(adultJournalKey('p2'), {...journal, name: 'Second child'});
    fireEvent.click(screen.getByRole('button', {name: 'Switch device'}));
    expect(await screen.findByLabelText('Full name')).toHaveValue('Second child');
    expect(updateAdultJournal).not.toHaveBeenCalled();
});
it('stages dated record removal until save and keeps it across focus refreshes', async () => {
    editor(); health();
    fireEvent.click(screen.getByRole('button', {name: 'Remove'}));
    await refresh();
    expect(screen.queryByLabelText('Pulse')).not.toBeInTheDocument();
    expect(updateAdultJournal).not.toHaveBeenCalled(); save();
    await waitFor(() => expect(updateAdultJournal).toHaveBeenCalledWith('p1', {vitalSigns: {}}));
    await waitFor(() => expect(client.getQueryData(adultJournalKey('p1'))).toEqual({...journal, vitalSigns: {}}));
});
it('keeps the identifier masked when switching sections', () => {
    editor();
    expect(screen.getByLabelText('Personal identification number is hidden')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Reveal'}));
    health();
    fireEvent.click(screen.getByRole('tab', {name: /Home/}));
    expect(screen.getByLabelText('Personal identification number is hidden')).toBeInTheDocument();
});

it('cancels late focus reads so they cannot overwrite a confirmed save', async () => {
    let resolveRead!: (value: typeof journal) => void;
    let resolveSave!: () => void;
    (updateAdultJournal as jest.Mock).mockReturnValueOnce(new Promise<void>((done) => {resolveSave = done;}));
    editor(); change('Full name', 'Saved name'); save();
    await waitFor(() => expect(updateAdultJournal).toHaveBeenCalledTimes(1));
    (getAdultJournal as jest.Mock).mockReturnValueOnce(new Promise((done) => {resolveRead = done;}));
    await refresh();
    await waitFor(() => expect(getAdultJournal).toHaveBeenCalledTimes(1));
    await act(async () => {resolveSave();});
    await waitFor(() => expect(client.getQueryData(adultJournalKey('p1'))).toEqual({...journal, name: 'Saved name'}));
    await act(async () => {resolveRead({...journal, name: 'Outdated'});});
    expect(client.getQueryData(adultJournalKey('p1'))).toEqual({...journal, name: 'Saved name'});
    expect(screen.getByLabelText('Full name')).toHaveValue('Saved name');
    expect(screen.getByRole('button', {name: /Save journal/})).toBeDisabled();
});


it('keeps test and care drafts across section switches and remote refreshes', async () => {
    const initial = normalizeAdultJournal({...journal,
        laboratoryTests: {'2026-12-03': {description: 'Original test', assets: []}},
        consultations: {'2026-12-03': {interdisciplinaryConsultation: 'Consultation', recommendation: 'Original recommendation'}},
        followUp: {'2026-12-03': {appointments: 'Original appointment', monitoringProgress: ''}},
    });
    client.setQueryData(adultJournalKey('p1'), initial);
    editor(false);
    fireEvent.click(screen.getByRole('tab', {name: /Tests/}));
    change('Description', 'Draft test');
    fireEvent.click(screen.getByRole('tab', {name: /Care/}));
    change('Recommendation', 'Draft recommendation');
    change('Appointments', 'Draft appointment');
    (getAdultJournal as jest.Mock).mockResolvedValue({...initial, phone: '12345'});
    await refresh();
    expect(screen.getByLabelText('Recommendation')).toHaveValue('Draft recommendation');
    fireEvent.click(screen.getByRole('tab', {name: /Tests/}));
    expect(screen.getByLabelText('Description')).toHaveValue('Draft test');
    save();
    await waitFor(() => expect(updateAdultJournal).toHaveBeenCalledWith('p1', {
        'laboratoryTests.2026-12-03.description': 'Draft test',
        'consultations.2026-12-03.recommendation': 'Draft recommendation',
        'followUp.2026-12-03.appointments': 'Draft appointment',
    }));
});
