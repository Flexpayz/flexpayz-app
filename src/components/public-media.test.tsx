import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {QueryClient, QueryClientProvider, focusManager} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {getDownloadURL, getMetadata, FullMetadata} from 'firebase/storage';
import {UploadFilesPublicPage} from './upload-files-public';
import {UploadSongsPublicPage} from './upload-songs-public';
import {UploadVideoPublicPage} from './upload-video-public';
import {publicDocumentOptions, publicSongOptions} from '../query/publicMedia';
import {UPLOAD_FILE_SLOTS} from '../upload-files';
import {UPLOAD_SONG_SLOTS} from '../upload-songs';
import {defaultProduct} from '../firestore/schema/products';
import {PublicLanguageProvider} from '../public-i18n';
import {FlexPayzThemeProvider} from '../theme';
import {fetchYouTubeMetadata} from '../youtube-video';
import {downloadPublicDocument, sharePublicDocument} from '../public-documents';

jest.mock('../App', () => ({storage: {}}));
jest.mock('../firebase', () => ({storage: {}}));
jest.mock('firebase/storage', () => ({getMetadata: jest.fn(), getDownloadURL: jest.fn(), ref: (_storage: unknown, path: string) => ({path})}));
jest.mock('../public-documents', () => ({downloadPublicDocument: jest.fn(), sharePublicDocument: jest.fn()}));
jest.mock('../youtube-video', () => ({...jest.requireActual('../youtube-video'), fetchYouTubeMetadata: jest.fn()}));
jest.mock('react-youtube', () => ({__esModule: true, default: ({videoId}: {videoId: string}) => <div data-testid="youtube-player">{videoId}</div>}));
const metadata: FullMetadata = {bucket: 'test', fullPath: 'test', generation: '1', metageneration: '1', name: 'file', size: 1200,
    contentType: 'audio/mpeg', customMetadata: {originalName: 'track.mp3'}, timeCreated: '', updated: '', downloadTokens: undefined};
const product = {...defaultProduct, name: 'Public ring', filename1: 'Document one', filename2: 'Document two', song1: 'Track one', song2: 'Track two', youtubeLink: 'https://youtu.be/abcdefghijk'};
let client: QueryClient;
function page(kind: 'files' | 'songs' | 'video', data = product) {
    const component = kind === 'files' ? <UploadFilesPublicPage product={data} productId="p1" fromDashboard/> : kind === 'songs' ? <UploadSongsPublicPage product={data} productId="p1" fromDashboard/> : <UploadVideoPublicPage product={data} productId="p1" fromDashboard/>;
    return <QueryClientProvider client={client}><FlexPayzThemeProvider><MemoryRouter><PublicLanguageProvider productId="p1">{component}</PublicLanguageProvider></MemoryRouter></FlexPayzThemeProvider></QueryClientProvider>;
}
async function refresh() {
    await act(async () => {
        await client.invalidateQueries({refetchType: 'none'});
        focusManager.setFocused(false); focusManager.setFocused(true);
    });
}
beforeEach(() => {
    jest.resetAllMocks(); window.localStorage.clear(); window.history.replaceState({}, '', '/show-product?product_id=p1');
    client = new QueryClient({defaultOptions: {queries: {staleTime: 30_000, retry: false}, mutations: {retry: false}}});
    (getMetadata as jest.Mock).mockImplementation(async ({path}) => {if (path.endsWith('3')) throw {code: 'storage/object-not-found'}; return metadata;});
    (getDownloadURL as jest.Mock).mockImplementation(async ({path}) => 'https://files.example/' + path);
    (fetchYouTubeMetadata as jest.Mock).mockResolvedValue({title: 'Featured video', authorName: 'Author', thumbnailUrl: 'https://files.example/poster.jpg', source: 'oembed'});
    (downloadPublicDocument as jest.Mock).mockResolvedValue({status: 'success'});
    (sharePublicDocument as jest.Mock).mockResolvedValue({status: 'cancelled'});
    jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => {client.clear(); focusManager.setFocused(undefined); jest.restoreAllMocks();});
it('reuses cached document metadata and preserves download/share actions', async () => {
    for (const slot of UPLOAD_FILE_SLOTS) client.setQueryData(publicDocumentOptions('p1', slot).queryKey, {exists: slot.id !== 'file3', metadata});
    render(page('files'));
    expect(screen.getByRole('heading', {name: 'Document one'})).toBeInTheDocument();
    expect(getMetadata).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Download Document one'}));
    await waitFor(() => expect(downloadPublicDocument).toHaveBeenCalledWith(expect.objectContaining({storagePath: 'documents/p1/file1'})));
    fireEvent.click(screen.getByRole('button', {name: 'Share Document two'}));
    await waitFor(() => expect(sharePublicDocument).toHaveBeenCalledTimes(1));
});
it('retains known documents on focus failures, then reflects confirmed removal', async () => {
    render(page('files')); await screen.findByRole('heading', {name: 'Document one'});
    (getMetadata as jest.Mock).mockRejectedValue({code: 'storage/unauthorized'});
    await refresh(); await screen.findByText('Some files could not be refreshed.');
    expect(screen.getByRole('heading', {name: 'Document one'})).toBeInTheDocument();
    (getMetadata as jest.Mock).mockRejectedValue({code: 'storage/object-not-found'});
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    await waitFor(() => expect(screen.queryByRole('heading', {name: 'Document one'})).not.toBeInTheDocument());
});
it('shows partial documents during errors and retries without hiding available files', async () => {
    (getMetadata as jest.Mock).mockImplementation(async ({path}) => {if (!path.endsWith('1')) throw {code: 'storage/unauthorized'}; return metadata;});
    render(page('files')); await screen.findByRole('heading', {name: 'Document one'});
    await screen.findByRole('button', {name: 'Retry'});
    (getMetadata as jest.Mock).mockResolvedValue(metadata);
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    await screen.findByRole('heading', {name: 'Document two'});
});
it('keeps selected audio and playback position when unchanged data refreshes', async () => {
    const view = render(page('songs'));
    fireEvent.click(await screen.findByRole('button', {name: /Track two Track 2/}));
    fireEvent.click(screen.getByRole('button', {name: 'Play Track two'}));
    await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1));
    const audio = view.container.querySelector('audio')!;
    const calls = (HTMLMediaElement.prototype.load as jest.Mock).mock.calls.length;
    await refresh();
    expect(view.container.querySelector('audio')).toBe(audio);
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalledTimes(calls);
    expect(screen.getByRole('heading', {name: 'Track two'})).toBeInTheDocument();
});
it('handles removal of the selected last track and failed refreshes without crashing', async () => {
    const view = render(page('songs'));
    fireEvent.click(await screen.findByRole('button', {name: /Track two Track 2/}));
    (getMetadata as jest.Mock).mockRejectedValue({code: 'storage/unauthorized'});
    await refresh(); await screen.findByText('Some files could not be refreshed.');
    expect(screen.getByRole('heading', {name: 'Track two'})).toBeInTheDocument();
    (getMetadata as jest.Mock).mockImplementation(async ({path}) => {if (!path.endsWith('1')) throw {code: 'storage/object-not-found'}; return metadata;});
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    await screen.findByRole('heading', {name: 'Track one'});
    expect(view.container.querySelector('source')).toHaveAttribute('src', 'https://files.example/audio/p1/song1');
});
it('keeps a playable video fallback on metadata failure and caches successful retries', async () => {
    (fetchYouTubeMetadata as jest.Mock).mockResolvedValueOnce({source: 'fallback'});
    const view = render(page('video'));
    await screen.findByText('Video details could not be refreshed. You can still try playback.');
    expect(screen.queryByTestId('youtube-player')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    await screen.findByRole('heading', {name: 'Featured video'});
    fireEvent.click(await screen.findByRole('button', {name: /Play Featured video/}));
    expect(screen.getByTestId('youtube-player')).toHaveTextContent('abcdefghijk');
    await refresh();
    expect(screen.getByTestId('youtube-player')).toHaveTextContent('abcdefghijk');
    view.rerender(page('video', {...product, youtubeLink: 'https://youtu.be/lmnopqrstuv'}));
    expect(screen.queryByTestId('youtube-player')).not.toBeInTheDocument();
});
it('does not request metadata for invalid video links', () => {
    render(page('video', {...product, youtubeLink: 'invalid'}));
    expect(fetchYouTubeMetadata).not.toHaveBeenCalled();
});
it('reuses cached song URLs on remount', async () => {
    for (const slot of UPLOAD_SONG_SLOTS) client.setQueryData(publicSongOptions('p1', slot).queryKey, {metadata: {exists: slot.id === 'song1', metadata}, url: 'https://files.example/audio'});
    render(page('songs'));
    expect(screen.getByRole('heading', {name: 'Track one'})).toBeInTheDocument();
    expect(getMetadata).not.toHaveBeenCalled(); expect(getDownloadURL).not.toHaveBeenCalled();
});
