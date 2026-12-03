import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {focusManager, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {getDownloadURL, uploadBytes} from 'firebase/storage';
import {BusinessSettingsWrapper} from './business-settings';
import {createDeviceQueryClient} from '../query/client';
import {deviceKeys} from '../query/keys';
import {defaultProduct} from '../firestore/schema/products';
import {getProduct, updateProduct} from '../firestore/repositories/products';
import {FlexPayzThemeProvider} from '../theme';

jest.mock('../App', () => ({storage: {}}));
jest.mock('../Pages/login-page', () => ({notify: jest.fn()}));
jest.mock('./baby-journal-settings', () => ({DB_STORAGE: {IMAGES: 'images'}}));
jest.mock('./image-asset-upload', () => ({ImageAssetUpload: () => null}));
jest.mock('../business-card-save-diagnostics', () => ({
    createBusinessCardSaveTrace: () => ({run: (_stage: string, operation: () => unknown) => operation()}),
}));
jest.mock('firebase/storage', () => ({ref: (_storage: unknown, path: string) => ({path}), getDownloadURL: jest.fn(), uploadBytes: jest.fn()}));
jest.mock('../firestore/repositories/products', () => ({getProduct: jest.fn(), updateProduct: jest.fn()}));
jest.mock('../firestore/repositories/permissions', () => ({getPermissions: jest.fn()}));
jest.mock('../firestore/repositories/users', () => ({getUserProfile: jest.fn()}));

const product = {...defaultProduct, name: 'My ring', firstName: 'Alice', lastName: 'Jones'};
let client: ReturnType<typeof createDeviceQueryClient>;
function editor(cached = true) {
    window.history.replaceState({}, '', '/manage-device/business-card?product_id=p1');
    if (cached) client.setQueryData(deviceKeys.product('p1'), product);
    client.setQueryData(deviceKeys.list('owner'), [{id: 'p1', ...product}]);
    return render(<QueryClientProvider client={client}><FlexPayzThemeProvider>
        <MemoryRouter initialEntries={['/manage-device/business-card?product_id=p1']}><BusinessSettingsWrapper/></MemoryRouter>
    </FlexPayzThemeProvider></QueryClientProvider>);
}
async function advance(ms = 1250) {
    await act(async () => {jest.advanceTimersByTime(ms);});
}

beforeEach(() => {
    jest.clearAllMocks();
    client = createDeviceQueryClient();
    (getProduct as jest.Mock).mockResolvedValue(product);
    (updateProduct as jest.Mock).mockResolvedValue(undefined);
    (getDownloadURL as jest.Mock).mockRejectedValue({code: 'storage/object-not-found'});
    (uploadBytes as jest.Mock).mockResolvedValue({});
});
afterEach(() => {client.clear(); focusManager.setFocused(undefined); jest.useRealTimers();});

it('opens immediately from the workspace cache and preserves the product ID in navigation', async () => {
    editor();
    expect(screen.getByLabelText('First name')).toHaveValue('Alice');
    expect(screen.queryByText('Loading business card editor')).not.toBeInTheDocument();
    expect(getProduct).not.toHaveBeenCalled();
    expect(screen.getByRole('link', {name: 'Overview'})).toHaveAttribute('href', '/manage-device?product_id=p1');
});

it('loads missing cache data and offers Retry on initial failure', async () => {
    (getProduct as jest.Mock).mockRejectedValueOnce({code: 'unavailable'});
    editor(false);
    expect(await screen.findByText('Business Card unavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    expect(await screen.findByLabelText('First name')).toHaveValue('Alice');
});

it('refreshes stale data on focus without overwriting dirty fields or triggering a save', async () => {
    editor();
    // An invalid draft must survive the refresh and must not autosave.
    fireEvent.change(screen.getByLabelText('Primary email'), {target: {value: 'unfinished@'}});
    (getProduct as jest.Mock).mockResolvedValue({...product, email: 'remote@example.com', title: 'Updated remotely'});
    await act(async () => {
        await client.invalidateQueries({queryKey: deviceKeys.product('p1'), refetchType: 'none'});
        focusManager.setFocused(false);
        focusManager.setFocused(true);
    });
    await waitFor(() => expect(screen.getByLabelText('Professional title')).toHaveValue('Updated remotely'));
    expect(screen.getByLabelText('Primary email')).toHaveValue('unfinished@');
    expect(updateProduct).not.toHaveBeenCalled();
});

it('debounces autosave and updates shared product and dashboard caches', async () => {
    jest.useFakeTimers();
    editor();
    fireEvent.change(screen.getByLabelText('First name'), {target: {value: 'Bob'}});
    await advance(600);
    expect(updateProduct).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('First name'), {target: {value: 'Bobby'}});
    await advance();
    expect(updateProduct).toHaveBeenCalledTimes(1);
    expect(updateProduct).toHaveBeenCalledWith('p1', expect.objectContaining({firstName: 'Bobby'}));
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(expect.objectContaining({firstName: 'Bobby'}));
    expect(client.getQueryData(deviceKeys.list('owner'))).toEqual([expect.objectContaining({firstName: 'Bobby'})]);
});

it('saves edits made while an earlier autosave is in flight', async () => {
    jest.useFakeTimers();
    let finish!: () => void;
    (updateProduct as jest.Mock).mockImplementationOnce(() => new Promise<void>((resolve) => {finish = resolve;}));
    editor();
    fireEvent.change(screen.getByLabelText('First name'), {target: {value: 'Bob'}});
    await advance();
    fireEvent.change(screen.getByLabelText('First name'), {target: {value: 'Carol'}});
    await act(async () => {finish();});
    await advance();
    expect(updateProduct).toHaveBeenCalledTimes(2);
    expect(updateProduct).toHaveBeenLastCalledWith('p1', expect.objectContaining({firstName: 'Carol'}));
    expect(screen.getByLabelText('First name')).toHaveValue('Carol');
});

it('keeps failed autosave drafts and allows a manual retry with vCard generation', async () => {
    jest.useFakeTimers();
    (updateProduct as jest.Mock).mockRejectedValueOnce({code: 'permission-denied'});
    editor();
    fireEvent.change(screen.getByLabelText('First name'), {target: {value: 'Bob'}});
    await advance();
    expect(screen.getAllByText('Autosave failed. Your draft is still here.').length).toBeGreaterThan(0);
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(product);
    fireEvent.click(screen.getByRole('button', {name: 'Save changes'}));
    await advance(1);
    expect(updateProduct).toHaveBeenCalledTimes(2);
    expect(uploadBytes).toHaveBeenCalledWith({path: 'documents/p1/vCard'}, expect.any(File));
    expect(screen.getAllByText('Changes saved').length).toBeGreaterThan(0);
});

it('retains a successful Firestore save in cache if the subsequent vCard upload fails', async () => {
    (uploadBytes as jest.Mock).mockRejectedValueOnce({code: 'storage/unauthorized'});
    editor();
    fireEvent.change(screen.getByLabelText('First name'), {target: {value: 'Bob'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save changes'}));
    await waitFor(() => expect(screen.getAllByText('Save failed. Your draft is still here.').length).toBeGreaterThan(0));
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(expect.objectContaining({firstName: 'Bob'}));
    expect(screen.getByLabelText('First name')).toHaveValue('Bob');
});


it('keeps the editor mounted when a background refresh fails', async () => {
    editor();
    fireEvent.change(screen.getByLabelText('Primary email'), {target: {value: 'unfinished@'}});
    (getProduct as jest.Mock).mockRejectedValue({code: 'unavailable'});
    await act(async () => {await client.refetchQueries({queryKey: deviceKeys.product('p1')});});
    expect(await screen.findByText('Could not refresh your business card. Your draft is still here.')).toBeInTheDocument();
    expect(screen.getByLabelText('Primary email')).toHaveValue('unfinished@');
});

it('refreshes clean fields without autosaving the remote update', async () => {
    jest.useFakeTimers();
    editor();
    await act(async () => {client.setQueryData(deviceKeys.product('p1'), {...product, firstName: 'Remote'});});
    await advance();
    expect(screen.getByLabelText('First name')).toHaveValue('Remote');
    expect(updateProduct).not.toHaveBeenCalled();
});

it('pauses text saves during the existing PDF upload and preserves its metadata in the next autosave', async () => {
    jest.useFakeTimers();
    let finishUpload!: () => void;
    (uploadBytes as jest.Mock).mockImplementationOnce(() => new Promise<void>((resolve) => {finishUpload = resolve;}));
    const view = editor();
    const input = view.container.querySelector('input[type="file"]')!;
    fireEvent.change(input, {target: {files: [new File(['pdf'], 'profile.pdf', {type: 'application/pdf'})]}});
    fireEvent.change(screen.getByLabelText('First name'), {target: {value: 'Bob'}});
    await advance();
    expect(updateProduct).not.toHaveBeenCalled();
    expect(screen.getByRole('button', {name: 'Save changes'})).toBeDisabled();
    await act(async () => {finishUpload();});
    await advance();
    expect(updateProduct).toHaveBeenLastCalledWith('p1', expect.objectContaining({firstName: 'Bob', cv: true, businessFile: 'profile.pdf'}));
});

it('preserves a revert to the original value while a different value is being saved', async () => {
    jest.useFakeTimers();
    let finish!: () => void;
    (updateProduct as jest.Mock).mockImplementationOnce(() => new Promise<void>((resolve) => {finish = resolve;}));
    editor();
    fireEvent.change(screen.getByLabelText('First name'), {target: {value: 'Bob'}});
    await advance();
    fireEvent.change(screen.getByLabelText('First name'), {target: {value: 'Alice'}});
    await act(async () => {finish();});
    await advance();
    expect(screen.getByLabelText('First name')).toHaveValue('Alice');
    expect(updateProduct).toHaveBeenLastCalledWith('p1', expect.objectContaining({firstName: 'Alice'}));
});
