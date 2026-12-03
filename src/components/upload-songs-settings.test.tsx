import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {focusManager, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {deleteObject, getMetadata, FullMetadata} from 'firebase/storage';
import {UploadSongsSettingsWrapper} from './upload-songs-settings';
import {createDeviceQueryClient} from '../query/client';
import {deviceKeys} from '../query/keys';
import {cacheUploadSongMetadata, uploadSongMetadataKey, uploadSongMetadataOptions} from '../query/uploadSongs';
import {defaultProduct} from '../firestore/schema/products';
import {getProduct, updateProduct} from '../firestore/repositories/products';
import {FlexPayzThemeProvider} from '../theme';
import {useResumableFileUpload} from '../useResumableFileUpload';
import {UPLOAD_SONG_SLOTS, validateAudioFile} from '../upload-songs';

jest.mock('../App', () => ({storage: {}}));
jest.mock('../firebase', () => ({storage: {}}));
jest.mock('firebase/storage', () => ({ref: (_storage: unknown, path: string) => ({path}), getMetadata: jest.fn(), deleteObject: jest.fn()}));
jest.mock('../firestore/repositories/products', () => ({getProduct: jest.fn(), updateProduct: jest.fn()}));
jest.mock('../firestore/repositories/permissions', () => ({getPermissions: jest.fn()}));
jest.mock('../firestore/repositories/users', () => ({getUserProfile: jest.fn()}));
jest.mock('../useResumableFileUpload', () => ({useResumableFileUpload: jest.fn()}));

const product = {...defaultProduct, name: 'My ring', song1: 'Catalogue', song2: 'Prices'};
const metadata: FullMetadata = {
    bucket: 'test-bucket', fullPath: 'audio/p1/song1', generation: '1', metageneration: '1',
    name: 'song1', size: 1200, contentType: 'audio/mpeg', customMetadata: {originalName: 'catalogue.mp3'},
    timeCreated: '2026-12-03T00:00:00.000Z', updated: '2026-12-03T00:00:00.000Z', downloadTokens: undefined,
};
const upload = jest.fn();
const retry = jest.fn();
const cancel = jest.fn();
let client: ReturnType<typeof createDeviceQueryClient>;
function editor(cached = true) {
    if (cached) client.setQueryData(deviceKeys.product('p1'), product);
    client.setQueryData(deviceKeys.list('owner'), [{id: 'p1', ...product}]);
    if (cached) UPLOAD_SONG_SLOTS.forEach((slot, index) => client.setQueryData(uploadSongMetadataKey('p1', slot.id), index < 2 ? {exists: true, metadata} : {exists: false, error: 'missing'}));
    return render(<QueryClientProvider client={client}><FlexPayzThemeProvider>
        <MemoryRouter initialEntries={['/manage-device/upload-songs?product_id=p1']}><UploadSongsSettingsWrapper/></MemoryRouter>
    </FlexPayzThemeProvider></QueryClientProvider>);
}
const field = (index = 0) => screen.getAllByLabelText('Track title')[index];
const change = (index: number, value: string) => fireEvent.change(field(index), {target: {value}});
async function advance(ms = 1250) {await act(async () => {jest.advanceTimersByTime(ms);});}
const file = () => new File(['ID3'], 'new.mp3', {type: 'audio/mpeg'});

beforeEach(() => {
    jest.resetAllMocks();
    client = createDeviceQueryClient();
    (getProduct as jest.Mock).mockResolvedValue(product);
    (updateProduct as jest.Mock).mockResolvedValue(undefined);
    (getMetadata as jest.Mock).mockResolvedValue(metadata);
    (deleteObject as jest.Mock).mockResolvedValue(undefined);
    upload.mockResolvedValue(metadata);
    retry.mockResolvedValue(metadata);
    (useResumableFileUpload as jest.Mock).mockReturnValue({
        state: {status: 'idle', progress: 0, fileName: '', errorMessage: ''}, upload, retry, cancel, reset: jest.fn(),
    });
});
afterEach(() => {client.clear(); focusManager.setFocused(undefined); jest.useRealTimers();});

it('reuses product and metadata caches with the existing uploader and navigation', () => {
    editor();
    expect(field()).toHaveValue('Catalogue');
    expect(getProduct).not.toHaveBeenCalled();
    expect(getMetadata).not.toHaveBeenCalled();
    expect(useResumableFileUpload).toHaveBeenCalledWith({storagePath: 'audio/p1/song1', validateFile: validateAudioFile});
    expect(screen.getByRole('link', {name: 'Content'})).toHaveAttribute('href', '/manage-device?product_id=p1&tab=content');
});

it('loads product/metadata and retries a product failure', async () => {
    (getProduct as jest.Mock).mockRejectedValueOnce({code: 'unavailable'});
    editor(false);
    expect(await screen.findByText('Upload Songs unavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    expect((await screen.findAllByLabelText('Track title'))[0]).toHaveValue('Catalogue');
    expect(getMetadata).toHaveBeenCalledTimes(3);
});

it('debounces names and updates only edited filename fields in both caches', async () => {
    jest.useFakeTimers();
    editor();
    change(0, 'Draft');
    await advance(500);
    change(0, ' New catalogue ');
    await advance();
    expect(updateProduct).toHaveBeenCalledTimes(1);
    expect(updateProduct).toHaveBeenCalledWith('p1', {song1: 'New catalogue'});
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual({...product, song1: 'New catalogue'});
    expect(client.getQueryData(deviceKeys.list('owner'))).toEqual([{id: 'p1', ...product, song1: 'New catalogue'}]);
});

it('merges clean names on focus while keeping dirty names and known files during metadata failure', async () => {
    editor();
    change(0, '');
    (getProduct as jest.Mock).mockResolvedValue({...product, song1: 'Remote catalogue', song2: 'Remote prices'});
    (getMetadata as jest.Mock).mockRejectedValue({code: 'storage/unauthorized'});
    await act(async () => {
        await client.invalidateQueries({refetchType: 'none'});
        focusManager.setFocused(false);
        focusManager.setFocused(true);
    });
    await waitFor(() => expect(field(1)).toHaveValue('Remote prices'));
    expect(field()).toHaveValue('');
    expect(await screen.findByText('Some audio data could not be refreshed. Your drafts are still here.')).toBeInTheDocument();
    expect(client.getQueryData(uploadSongMetadataKey('p1', 'song1'))).toEqual({exists: true, metadata});
    expect(updateProduct).not.toHaveBeenCalled();
});

it('does not erase drafts when retrying a slot that has no cached metadata', async () => {
    (getMetadata as jest.Mock).mockImplementation(async (reference) => {
        if (reference.path.endsWith('song3')) throw {code: 'storage/unauthorized'};
        return metadata;
    });
    editor(false);
    await screen.findAllByLabelText('Track title');
    change(0, '');
    let finish!: (value: FullMetadata) => void;
    (getMetadata as jest.Mock).mockImplementation(() => new Promise((resolve) => {finish = resolve;}));
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    expect(field()).toHaveValue('');
    expect(screen.queryByText('Loading audio editor')).not.toBeInTheDocument();
    // Unfinished test reads are cancelled by client cleanup.
    expect(finish).toBeDefined();
});

it('saves edits made during an in-flight save, including reverts, without replacing other drafts', async () => {
    jest.useFakeTimers();
    let finish!: () => void;
    (updateProduct as jest.Mock).mockImplementationOnce(() => new Promise<void>((resolve) => {finish = resolve;}));
    editor();
    change(0, 'First write');
    await advance();
    change(0, 'Catalogue');
    change(1, 'New prices');
    await act(async () => {finish();});
    await advance();
    expect(updateProduct).toHaveBeenLastCalledWith('p1', {song1: 'Catalogue', song2: 'New prices'});
    expect(field(1)).toHaveValue('New prices');
});

it('retains failed name drafts for manual retry', async () => {
    jest.useFakeTimers();
    (updateProduct as jest.Mock).mockRejectedValueOnce({code: 'permission-denied'});
    editor();
    change(0, 'New catalogue');
    await advance();
    expect(field()).toHaveValue('New catalogue');
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(product);
    fireEvent.click(screen.getByRole('button', {name: 'Save changes'}));
    await advance();
    expect(updateProduct).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual({...product, song1: 'New catalogue'});
});

it('uploads and names an empty slot without discarding another slot draft', async () => {
    jest.useFakeTimers();
    const view = editor();
    change(0, 'My draft catalogue');
    fireEvent.change(view.container.querySelector('#upload-song3')!, {target: {files: [file()]}});
    await advance(1);
    expect(updateProduct).toHaveBeenCalledWith('p1', {song3: 'new'});
    expect(field()).toHaveValue('My draft catalogue');
    expect(client.getQueryData(uploadSongMetadataKey('p1', 'song3'))).toEqual({exists: true, metadata});
    await advance();
    expect(updateProduct).toHaveBeenLastCalledWith('p1', {song1: 'My draft catalogue'});
});

it('keeps the name typed during replacement instead of restoring the upload-start name', async () => {
    jest.useFakeTimers();
    let finish!: (value: FullMetadata) => void;
    upload.mockImplementationOnce(() => new Promise((resolve) => {finish = resolve;}));
    const view = editor();
    fireEvent.change(view.container.querySelector('#upload-song1')!, {target: {files: [file()]}});
    change(0, 'Typed during upload');
    await act(async () => {finish(metadata);});
    await advance();
    expect(field()).toHaveValue('Typed during upload');
    expect(updateProduct).toHaveBeenLastCalledWith('p1', {song1: 'Typed during upload'});
});

it('keeps cancelled or failed uploads from changing the caches', async () => {
    upload.mockResolvedValue(null);
    const view = editor();
    fireEvent.change(view.container.querySelector('#upload-song3')!, {target: {files: [file()]}});
    await act(async () => {});
    expect(updateProduct).not.toHaveBeenCalled();
    expect(client.getQueryData(uploadSongMetadataKey('p1', 'song3'))).toEqual({exists: false, error: 'missing'});
});

it('records Storage deletion even if clearing the Firestore name fails, then supports retry', async () => {
    (updateProduct as jest.Mock).mockRejectedValueOnce({code: 'permission-denied'});
    (getMetadata as jest.Mock).mockRejectedValue({code: 'storage/object-not-found'});
    editor();
    fireEvent.click(screen.getAllByRole('button', {name: 'Remove'})[0]);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', {name: 'Remove track'}));
    expect(await screen.findByText('Removal did not complete. Check the slot state and try again.')).toBeInTheDocument();
    expect(client.getQueryData(uploadSongMetadataKey('p1', 'song1'))).toEqual({exists: false, error: 'missing'});
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(product);
    fireEvent.click(within(dialog).getByRole('button', {name: 'Remove track'}));
    await waitFor(() => expect(client.getQueryData(deviceKeys.product('p1'))).toEqual({...product, song1: ''}));
    expect(deleteObject).toHaveBeenCalledWith({path: 'audio/p1/song1'});
});

it('prevents a late metadata read from replacing confirmed upload metadata', async () => {
    let finish!: (value: FullMetadata) => void;
    (getMetadata as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => {finish = resolve;}));
    const read = client.fetchQuery(uploadSongMetadataOptions('p1', UPLOAD_SONG_SLOTS[0])).catch(() => undefined);
    const replacement = {...metadata, size: 5000};
    await cacheUploadSongMetadata(client, 'p1', 'song1', {exists: true, metadata: replacement});
    finish(metadata);
    await read;
    expect(client.getQueryData(uploadSongMetadataKey('p1', 'song1'))).toEqual({exists: true, metadata: replacement});
});

it('keeps uploaded metadata and the draft when the automatic filename write fails', async () => {
    jest.useFakeTimers();
    (updateProduct as jest.Mock).mockRejectedValueOnce({code: 'permission-denied'});
    const view = editor();
    fireEvent.change(view.container.querySelector('#upload-song3')!, {target: {files: [file()]}});
    await advance(1);
    expect(screen.getAllByText('The track uploaded, but its title could not be saved. Your draft is still here.').length).toBeGreaterThan(0);
    expect(client.getQueryData(uploadSongMetadataKey('p1', 'song3'))).toEqual({exists: true, metadata});
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(product);
    await waitFor(() => expect(field(2)).toHaveValue('new'));
    fireEvent.click(screen.getByRole('button', {name: 'Save changes'}));
    await advance();
    expect(updateProduct).toHaveBeenLastCalledWith('p1', {song3: 'new'});
});

it('keeps the existing file when deletion and its verification read both fail', async () => {
    (deleteObject as jest.Mock).mockRejectedValue({code: 'storage/unauthorized'});
    (getMetadata as jest.Mock).mockRejectedValue({code: 'storage/unauthorized'});
    editor();
    fireEvent.click(screen.getAllByRole('button', {name: 'Remove'})[0]);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', {name: 'Remove track'}));
    await screen.findByText('Removal did not complete. Check the slot state and try again.');
    expect(updateProduct).not.toHaveBeenCalled();
    expect(client.getQueryData(uploadSongMetadataKey('p1', 'song1'))).toEqual({exists: true, metadata});
});

it('continues to expose cancellation through the shared uploader', () => {
    (useResumableFileUpload as jest.Mock).mockReturnValue({
        state: {status: 'uploading', progress: 50, fileName: 'new.mp3', fileSize: 1200, errorMessage: ''}, upload, retry, cancel, reset: jest.fn(),
    });
    editor();
    fireEvent.click(screen.getAllByRole('button', {name: 'Cancel upload'})[0]);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(updateProduct).not.toHaveBeenCalled();
});

it('retries an audio upload and caches its metadata and extension-free title', async () => {
    jest.useFakeTimers();
    (useResumableFileUpload as jest.Mock).mockReturnValue({
        state: {status: 'error', progress: 0, fileName: 'recovered.m4a', errorMessage: 'Upload interrupted'}, upload, retry, cancel, reset: jest.fn(),
    });
    editor();
    fireEvent.click(screen.getAllByRole('button', {name: 'Retry upload'})[2]);
    await advance();
    expect(retry).toHaveBeenCalledTimes(1);
    expect(updateProduct).toHaveBeenCalledWith('p1', {song3: 'recovered'});
    expect(client.getQueryData(uploadSongMetadataKey('p1', 'song3'))).toEqual({exists: true, metadata});
});
