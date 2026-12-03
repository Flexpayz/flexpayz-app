import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {focusManager, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter, Route, Routes, useNavigate} from 'react-router-dom';
import {UploadVideoSettingsWrapper} from './upload-video-settings';
import {createDeviceQueryClient} from '../query/client';
import {deviceKeys} from '../query/keys';
import {defaultProduct} from '../firestore/schema/products';
import {getProduct, updateProduct} from '../firestore/repositories/products';
import {fetchYouTubeMetadata, getFallbackYouTubeMetadata, parseYouTubeUrl} from '../youtube-video';
import {FlexPayzThemeProvider} from '../theme';

jest.mock('../firestore/repositories/products', () => ({getProduct: jest.fn(), updateProduct: jest.fn()}));
jest.mock('../firestore/repositories/permissions', () => ({getPermissions: jest.fn()}));
jest.mock('../firestore/repositories/users', () => ({getUserProfile: jest.fn()}));
jest.mock('../youtube-video', () => ({...jest.requireActual('../youtube-video'), fetchYouTubeMetadata: jest.fn()}));
jest.mock('react-youtube', () => () => null);
const original = 'https://www.youtube.com/watch?v=abcdefghijk';
const replacement = 'https://www.youtube.com/watch?v=lmnopqrstuv';
const third = 'https://www.youtube.com/watch?v=12345678901';
const product = {...defaultProduct, name: 'My ring', youtubeLink: original};
let client: ReturnType<typeof createDeviceQueryClient>;
function Navigation() {
    const navigate = useNavigate();
    return <button onClick={() => navigate('/manage-device/upload-video?product_id=p2')}>Switch device</button>;
}
function editor(cached = true, entry = '/manage-device/upload-video?product_id=p1') {
    if (cached) client.setQueryData(deviceKeys.product('p1'), product);
    client.setQueryData(deviceKeys.list('owner'), [{id: 'p1', ...product}]);
    return render(<QueryClientProvider client={client}><FlexPayzThemeProvider><MemoryRouter initialEntries={[entry]}>
        <Navigation/><Routes><Route path="/manage-device/upload-video" element={<UploadVideoSettingsWrapper/>}/>
        <Route path="/manage-device" element={<h1>Device workspace</h1>}/></Routes>
    </MemoryRouter></FlexPayzThemeProvider></QueryClientProvider>);
}
const input = () => screen.getByLabelText('YouTube link');
const change = (value: string) => fireEvent.change(input(), {target: {value}});
const save = () => fireEvent.click(screen.getByRole('button', {name: 'Save changes'}));
async function check(value = replacement) {
    change(value);
    fireEvent.click(screen.getByRole('button', {name: 'Check video'}));
    await waitFor(() => expect(screen.getByRole('button', {name: 'Save changes'})).toBeEnabled());
}
async function refresh() {
    await act(async () => {
        await client.invalidateQueries({queryKey: deviceKeys.product('p1'), refetchType: 'none'});
        focusManager.setFocused(false);
        focusManager.setFocused(true);
    });
}
beforeEach(() => {
    jest.resetAllMocks();
    client = createDeviceQueryClient();
    (getProduct as jest.Mock).mockResolvedValue(product);
    (updateProduct as jest.Mock).mockResolvedValue(undefined);
    (fetchYouTubeMetadata as jest.Mock).mockImplementation(async (parsed) => getFallbackYouTubeMetadata(parsed));
});
afterEach(() => {client.clear(); focusManager.setFocused(undefined);});

it('reuses product cache and router navigation', async () => {
    editor();
    expect(input()).toHaveValue(original);
    expect(getProduct).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('link', {name: 'Content'}));
    expect(await screen.findByText('Device workspace')).toBeInTheDocument();
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(product);
});
it('retries initial load errors', async () => {
    (getProduct as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    editor(false);
    await screen.findByText('Upload Video unavailable');
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    expect(await screen.findByLabelText('YouTube link')).toHaveValue(original);
});
it.each(['', '?product_id=missing'])('handles missing devices: %s', async (search) => {
    (getProduct as jest.Mock).mockResolvedValue(null);
    editor(false, `/manage-device/upload-video${search}`);
    await screen.findByText('Device not found');
});
it('requires checking the current draft and explicit saving, then patches both caches', async () => {
    editor();
    change(replacement);
    expect(screen.getByRole('button', {name: 'Save changes'})).toBeDisabled();
    await check('https://youtu.be/lmnopqrstuv');
    expect(updateProduct).not.toHaveBeenCalled();
    save();
    await waitFor(() => expect(client.getQueryData(deviceKeys.product('p1'))).toEqual({...product, youtubeLink: replacement}));
    expect(updateProduct).toHaveBeenCalledWith('p1', {youtubeLink: replacement});
    expect(client.getQueryData(deviceKeys.list('owner'))).toEqual([{id: 'p1', ...product, youtubeLink: replacement}]);
});
it('refreshes clean data on focus but preserves invalid and empty drafts', async () => {
    editor();
    (getProduct as jest.Mock).mockResolvedValue({...product, youtubeLink: replacement});
    await refresh();
    await waitFor(() => expect(input()).toHaveValue(replacement));
    change('unfinished');
    (getProduct as jest.Mock).mockResolvedValue({...product, youtubeLink: third});
    await refresh();
    expect(input()).toHaveValue('unfinished');
    change('');
    await refresh();
    expect(input()).toHaveValue('');
});
it('retains the editor and draft after a failed background refresh', async () => {
    editor();
    change(replacement);
    (getProduct as jest.Mock).mockRejectedValue(new Error('offline'));
    await refresh();
    await screen.findByText('Could not refresh your video. Your draft is still here.');
    expect(input()).toHaveValue(replacement);
});
it('ignores late check results and refuses to publish a previously checked link after editing', async () => {
    let resolve!: (value: ReturnType<typeof getFallbackYouTubeMetadata>) => void;
    (fetchYouTubeMetadata as jest.Mock).mockReturnValueOnce(new Promise((done) => {resolve = done;}));
    editor();
    change(replacement);
    fireEvent.click(screen.getByRole('button', {name: 'Check video'}));
    change(third);
    await act(async () => {resolve(getFallbackYouTubeMetadata(parseYouTubeUrl(replacement)!));});
    expect(input()).toHaveValue(third);
    expect(screen.getByRole('button', {name: 'Save changes'})).toBeDisabled();
    await check(third);
    change(replacement);
    expect(screen.getByRole('button', {name: 'Save changes'})).toBeDisabled();
});
it('preserves edits made while saving and requires a new check', async () => {
    let resolve!: () => void;
    (updateProduct as jest.Mock).mockReturnValueOnce(new Promise<void>((done) => {resolve = done;}));
    editor();
    await check();
    save();
    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1));
    change(third);
    await act(async () => {resolve();});
    expect(input()).toHaveValue(third);
    expect(screen.getByRole('button', {name: 'Save changes'})).toBeDisabled();
    await check(third);
    save();
    await waitFor(() => expect(updateProduct).toHaveBeenLastCalledWith('p1', {youtubeLink: third}));
});
it('retains failed saves for manual retry', async () => {
    (updateProduct as jest.Mock).mockRejectedValueOnce(new Error('denied'));
    editor();
    await check();
    save();
    await waitFor(() => expect(screen.getAllByText('Save failed. Your draft is still here.').length).toBeGreaterThan(0));
    expect(input()).toHaveValue(replacement);
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(product);
    save();
    await waitFor(() => expect(client.getQueryData(deviceKeys.product('p1'))).toEqual({...product, youtubeLink: replacement}));
});
it('stages removal until explicit save', async () => {
    editor();
    fireEvent.click(screen.getByRole('button', {name: 'Remove video'}));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', {name: 'Remove video'}));
    expect(updateProduct).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    save();
    await waitFor(() => expect(client.getQueryData(deviceKeys.product('p1'))).toEqual({...product, youtubeLink: ''}));
});
it('reuses fresh metadata and resets drafts when switching devices', async () => {
    editor();
    await check();
    await check(third);
    await check(replacement);
    expect(fetchYouTubeMetadata).toHaveBeenCalledTimes(2);
    client.setQueryData(deviceKeys.product('p2'), {...product, youtubeLink: third});
    fireEvent.click(screen.getByRole('button', {name: 'Switch device'}));
    await waitFor(() => expect(input()).toHaveValue(third));
    expect(updateProduct).not.toHaveBeenCalled();
});
