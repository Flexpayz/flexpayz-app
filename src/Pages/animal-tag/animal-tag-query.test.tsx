import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {focusManager, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter, useNavigate} from 'react-router-dom';
import {AnimalTagSettingsWrapper} from './animal-tag-settings';
import {AnimalTagPreviewWrapper} from './animal-tag-preview';
import {createDeviceQueryClient} from '../../query/client';
import {animalTagKey, publicAnimalTagOptions, mergeAnimalTagDraft} from '../../query/animalTag';
import {getAnimalTag, updateAnimalTag} from '../../firestore/repositories/animalTags';
import {normalizeAnimalTag} from '../../firestore/schema/animalTag';
import {PublicLanguageProvider} from '../../public-i18n';
import {FlexPayzThemeProvider} from '../../theme';

jest.mock('../../App', () => ({storage: {}, db: {}}));
jest.mock('../../firestore/repositories/animalTags', () => ({getAnimalTag: jest.fn(), updateAnimalTag: jest.fn()}));
jest.mock('../../components/profile-upload', () => ({ProfileUpload: () => <div>Photo uploader</div>}));
jest.mock('../../components/home-baby-journal-preview', () => ({ProfilePicturePreview: () => <div>Photo</div>}));
jest.mock('react-phone-input-material-ui', () => ({__esModule: true, default: () => <div>Phone input</div>}));
const tag = normalizeAnimalTag({name: 'Milo', breed: 'Terrier', contact: {name: 'Owner', email: 'old@example.com'}});
let client: ReturnType<typeof createDeviceQueryClient>;
function Navigation() {const navigate = useNavigate(); return <button onClick={() => navigate('/manage-device/animal-tag?product_id=p2')}>Switch device</button>;}
function page(publicPage = false, id = 'p1') {
    return <QueryClientProvider client={client}><FlexPayzThemeProvider><MemoryRouter initialEntries={['/manage-device/animal-tag?product_id=' + id]}>
        <PublicLanguageProvider productId={id}><Navigation/>{publicPage ? <AnimalTagPreviewWrapper productId={id} fromDashboard/> : <AnimalTagSettingsWrapper/>}</PublicLanguageProvider>
    </MemoryRouter></FlexPayzThemeProvider></QueryClientProvider>;
}
async function refresh() {await act(async () => {await client.invalidateQueries({refetchType: 'none'}); focusManager.setFocused(false); focusManager.setFocused(true);});}
const animalName = () => screen.getAllByLabelText('Name')[0];
const changeName = (value: string) => fireEvent.change(animalName(), {target: {value}});
beforeEach(() => {
    jest.resetAllMocks(); window.localStorage.clear(); window.history.replaceState({}, '', '/manage-device/animal-tag?product_id=p1');
    client = createDeviceQueryClient(); (getAnimalTag as jest.Mock).mockResolvedValue(tag); (updateAnimalTag as jest.Mock).mockResolvedValue(undefined);
});
afterEach(() => {client.clear(); focusManager.setFocused(undefined); jest.restoreAllMocks();});
it('uses editor cache and merges untouched nested fields while preserving drafts', async () => {
    client.setQueryData(animalTagKey('p1'), tag); render(page()); expect(animalName()).toHaveValue('Milo'); expect(getAnimalTag).not.toHaveBeenCalled();
    changeName('Draft'); fireEvent.change(screen.getAllByLabelText('Name')[1], {target: {value: 'Local owner'}});
    (getAnimalTag as jest.Mock).mockResolvedValue({...tag, name: 'Remote', breed: 'Updated breed', contact: {...tag.contact, name: 'Remote owner', email: 'new@example.com'}});
    await refresh(); await waitFor(() => expect(screen.getByLabelText('Breed')).toHaveValue('Updated breed'));
    expect(animalName()).toHaveValue('Draft'); expect(screen.getAllByLabelText('Name')[1]).toHaveValue('Local owner'); expect(screen.getByLabelText('Email')).toHaveValue('new@example.com');
});
it('preserves edits and reverts made during saving and updates only the editor cache', async () => {
    let resolve!: () => void; (updateAnimalTag as jest.Mock).mockImplementationOnce(() => new Promise<void>(done => {resolve = done;}));
    client.setQueryData(animalTagKey('p1'), tag); client.setQueryData(publicAnimalTagOptions('p1').queryKey, tag); render(page());
    changeName('Submitted'); fireEvent.click(screen.getByRole('button', {name: 'Save animal tag'}));
    await waitFor(() => expect(updateAnimalTag).toHaveBeenCalledTimes(1));
    changeName('Milo'); expect(screen.getByRole('button', {name: 'Saving…'})).toBeDisabled();
    await act(async () => resolve()); await screen.findByText('Unsaved changes');
    expect(animalName()).toHaveValue('Milo'); expect(client.getQueryData(animalTagKey('p1'))).toEqual({...tag, name: 'Submitted'});
    expect(client.getQueryData(publicAnimalTagOptions('p1').queryKey)).toEqual(tag);
    fireEvent.click(screen.getByRole('button', {name: 'Save animal tag'})); await screen.findByText('Animal tag saved');
    expect(updateAnimalTag).toHaveBeenLastCalledWith('p1', tag);
});
it('retains failed drafts for retry and keeps the editor on background read errors', async () => {
    client.setQueryData(animalTagKey('p1'), tag); (updateAnimalTag as jest.Mock).mockRejectedValueOnce(new Error('offline')); render(page()); changeName('Draft');
    fireEvent.click(screen.getByRole('button', {name: 'Save animal tag'})); await screen.findByText('Animal tag could not be saved. Please try again.');
    expect(animalName()).toHaveValue('Draft'); expect(updateAnimalTag).toHaveBeenCalledTimes(1);
    (getAnimalTag as jest.Mock).mockRejectedValue(new Error('offline')); await refresh(); await screen.findByText(/Could not refresh animal tag/);
    expect(animalName()).toHaveValue('Draft'); fireEvent.click(screen.getByRole('button', {name: 'Save animal tag'})); await screen.findByText('Animal tag saved');
});
it('retries initial errors and resets drafts when switching product', async () => {
    (getAnimalTag as jest.Mock).mockRejectedValue(new Error('offline')); render(page()); expect(screen.getByText('Loading animal tag')).toBeInTheDocument();
    await screen.findByRole('button', {name: 'Retry'}); (getAnimalTag as jest.Mock).mockResolvedValue(tag); fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    await screen.findAllByLabelText('Name'); changeName('Draft'); (getAnimalTag as jest.Mock).mockResolvedValue({...tag, name: 'Second'});
    fireEvent.click(screen.getByRole('button', {name: 'Switch device'})); await waitFor(() => expect(animalName()).toHaveValue('Second'));
    expect(screen.getByRole('button', {name: 'Save animal tag'})).toBeDisabled();
});
it.each([false, true])('does not fetch an absent product ID, public=%s', async publicPage => {
    render(page(publicPage, '')); expect(getAnimalTag).not.toHaveBeenCalled();
    expect(screen.getByText(publicPage ? 'Animal tag unavailable. Please try again.' : 'Device not found.')).toBeInTheDocument();
});
it('isolates public reads, refreshes lost status and hides data after read errors', async () => {
    client.setQueryData(animalTagKey('p1'), {...tag, name: 'Private draft'}); const view = render(page(true)); await screen.findByText('Milo');
    expect(screen.queryByText('Private draft')).not.toBeInTheDocument(); expect(screen.queryByText('Send location')).not.toBeInTheDocument();
    (getAnimalTag as jest.Mock).mockResolvedValue({...tag, isLost: true}); await refresh(); await screen.findByText('Send location');
    (getAnimalTag as jest.Mock).mockRejectedValue(new Error('denied')); await refresh(); await screen.findByRole('button', {name: 'Retry'}); expect(screen.queryByText('Milo')).not.toBeInTheDocument();
    (getAnimalTag as jest.Mock).mockResolvedValue(tag); fireEvent.click(screen.getByRole('button', {name: 'Retry'})); await screen.findByText('Milo');
    const reads = (getAnimalTag as jest.Mock).mock.calls.length; view.unmount(); render(page(true)); expect(screen.getByText('Milo')).toBeInTheDocument(); expect(getAnimalTag).toHaveBeenCalledTimes(reads);
});

it('preserves empty values, false toggles and changed photo arrays during refresh', () => {
    const baseline = {...tag, isLost: true, photo: [{name: 'old', url: 'old.jpg'}]};
    const draft = {...baseline, name: '', isLost: false, photo: [], contact: {...baseline.contact, email: ''}};
    const remote = {...baseline, age: '5', contact: {...baseline.contact, address: 'New address'}};
    expect(mergeAnimalTagDraft(remote, draft, baseline)).toEqual({...draft, age: '5', contact: {...draft.contact, address: 'New address'}});
});
it('does not show the previous public tag while a different product loads', async () => {
    const view = render(page(true)); await screen.findByText('Milo');
    (getAnimalTag as jest.Mock).mockImplementation(() => new Promise(() => {}));
    view.rerender(page(true, 'p2'));
    expect(screen.queryByText('Milo')).not.toBeInTheDocument();
    expect(screen.getByText('Loading animal tag')).toBeInTheDocument();
    await waitFor(() => expect(getAnimalTag).toHaveBeenLastCalledWith('p2'));
});
