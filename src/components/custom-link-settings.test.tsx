import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {focusManager, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter, Route, Routes, useNavigate} from 'react-router-dom';
import {CustomLinkSettingsWrapper} from './custom-link-settings';
import {createDeviceQueryClient} from '../query/client';
import {deviceKeys} from '../query/keys';
import {defaultProduct} from '../firestore/schema/products';
import {getProduct, updateProduct} from '../firestore/repositories/products';
import {FlexPayzThemeProvider} from '../theme';

jest.mock('../firestore/repositories/products', () => ({getProduct: jest.fn(), updateProduct: jest.fn()}));
jest.mock('../firestore/repositories/permissions', () => ({getPermissions: jest.fn()}));
jest.mock('../firestore/repositories/users', () => ({getUserProfile: jest.fn()}));

const product = {...defaultProduct, name: 'My ring', customLink: 'https://original.example'};
let client: ReturnType<typeof createDeviceQueryClient>;
function NavigationProbe() {
    const navigate = useNavigate();
    return <button onClick={() => navigate('/manage-device/custom-link?product_id=p2')}>Switch device</button>;
}
function editor(cached = true, entry = '/manage-device/custom-link?product_id=p1') {
    if (cached) client.setQueryData(deviceKeys.product('p1'), product);
    client.setQueryData(deviceKeys.list('owner'), [{id: 'p1', ...product}]);
    return render(<QueryClientProvider client={client}><FlexPayzThemeProvider>
        <MemoryRouter initialEntries={[entry]}><NavigationProbe/><Routes>
            <Route path="/manage-device/custom-link" element={<CustomLinkSettingsWrapper/>}/>
            <Route path="/manage-device" element={<h1>Device workspace</h1>}/>
        </Routes></MemoryRouter>
    </FlexPayzThemeProvider></QueryClientProvider>);
}
const change = (value: string) => fireEvent.change(screen.getByLabelText('Destination URL'), {target: {value}});
async function advance(ms = 1250) {await act(async () => {jest.advanceTimersByTime(ms);});}

beforeEach(() => {
    jest.resetAllMocks();
    client = createDeviceQueryClient();
    (getProduct as jest.Mock).mockResolvedValue(product);
    (updateProduct as jest.Mock).mockResolvedValue(undefined);
});
afterEach(() => {client.clear(); focusManager.setFocused(undefined); jest.useRealTimers();});

it('uses the workspace cache immediately and navigates back without discarding it', async () => {
    editor();
    expect(screen.getByLabelText('Destination URL')).toHaveValue(product.customLink);
    expect(screen.queryByText('Loading custom link editor')).not.toBeInTheDocument();
    expect(getProduct).not.toHaveBeenCalled();
    expect(screen.getByRole('link', {name: 'Content'})).toHaveAttribute('href', '/manage-device?product_id=p1&tab=content');
    fireEvent.click(screen.getByRole('link', {name: 'Overview'}));
    expect(await screen.findByRole('heading', {name: 'Device workspace'})).toBeInTheDocument();
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(product);
});

it('retries an initial load failure', async () => {
    (getProduct as jest.Mock).mockRejectedValueOnce({code: 'unavailable'});
    editor(false);
    expect(await screen.findByText('Custom Link unavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    expect(await screen.findByLabelText('Destination URL')).toHaveValue(product.customLink);
});

it.each(['', '?product_id=missing'])('handles missing product data for query %s', async (query) => {
    (getProduct as jest.Mock).mockResolvedValue(null);
    editor(false, `/manage-device/custom-link${query}`);
    expect(await screen.findByText('Device not found')).toBeInTheDocument();
    if (!query) expect(getProduct).not.toHaveBeenCalled();
});

it('debounces normalized URLs and writes only the customLink field into both caches', async () => {
    jest.useFakeTimers();
    editor();
    change('first.example');
    await advance(600);
    change('WWW.Final.Example/path');
    await advance();
    expect(updateProduct).toHaveBeenCalledTimes(1);
    expect(updateProduct).toHaveBeenCalledWith('p1', {customLink: 'https://www.final.example/path'});
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual({...product, customLink: 'https://www.final.example/path'});
    expect(client.getQueryData(deviceKeys.list('owner'))).toEqual([{id: 'p1', ...product, customLink: 'https://www.final.example/path'}]);
});

it.each(['', 'javascript:alert(1)', 'https://user:pass@example.com'])('does not save an invalid or empty destination: %s', async (draft) => {
    jest.useFakeTimers();
    editor();
    change(draft);
    await advance();
    expect(screen.getByRole('button', {name: 'Save changes'})).toBeDisabled();
    expect(updateProduct).not.toHaveBeenCalled();
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(product);
});

it('refreshes clean data on focus and preserves invalid local drafts on subsequent refreshes', async () => {
    editor();
    (getProduct as jest.Mock).mockResolvedValue({...product, customLink: 'https://remote.example'});
    await act(async () => {
        await client.invalidateQueries({queryKey: deviceKeys.product('p1'), refetchType: 'none'});
        focusManager.setFocused(false);
        focusManager.setFocused(true);
    });
    await waitFor(() => expect(screen.getByLabelText('Destination URL')).toHaveValue('https://remote.example'));
    change('javascript:unfinished');
    await act(async () => {
        client.setQueryData(deviceKeys.product('p1'), {...product, customLink: 'https://newer.example'});
    });
    expect(screen.getByLabelText('Destination URL')).toHaveValue('javascript:unfinished');
    expect(await screen.findByText('Current live URL remains unchanged: newer.example')).toBeInTheDocument();
    expect(updateProduct).not.toHaveBeenCalled();
});

it('preserves the draft when a refresh fails', async () => {
    editor();
    change('javascript:unfinished');
    (getProduct as jest.Mock).mockRejectedValue({code: 'unavailable'});
    await act(async () => {await client.refetchQueries({queryKey: deviceKeys.product('p1')});});
    expect(await screen.findByText('Could not refresh your custom link. Your draft is still here.')).toBeInTheDocument();
    expect(screen.getByLabelText('Destination URL')).toHaveValue('javascript:unfinished');
});

it.each(['https://newer.example', product.customLink])('queues an edit made during a save, including a revert: %s', async (next) => {
    jest.useFakeTimers();
    let finish!: () => void;
    (updateProduct as jest.Mock).mockImplementationOnce(() => new Promise<void>((resolve) => {finish = resolve;}));
    editor();
    change('first.example');
    await advance();
    change(next);
    await act(async () => {finish();});
    await advance();
    expect(updateProduct).toHaveBeenCalledTimes(2);
    expect(updateProduct).toHaveBeenLastCalledWith('p1', {customLink: next});
    expect(screen.getByLabelText('Destination URL')).toHaveValue(next);
});

it('retains failed drafts for manual retry and cancels the pending autosave on manual save', async () => {
    jest.useFakeTimers();
    (updateProduct as jest.Mock).mockRejectedValueOnce({code: 'permission-denied'});
    editor();
    change('next.example');
    fireEvent.click(screen.getByRole('button', {name: 'Save changes'}));
    await advance();
    expect(updateProduct).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(product);
    expect(screen.getByLabelText('Destination URL')).toHaveValue('next.example');
    expect(screen.getAllByText('Save failed. Your draft is still here.').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', {name: 'Save changes'}));
    await advance();
    expect(updateProduct).toHaveBeenCalledTimes(2);
    expect(screen.getAllByText('Destination saved').length).toBeGreaterThan(0);
});

it('resets the draft on product changes and cancels the previous product autosave timer', async () => {
    jest.useFakeTimers();
    client.setQueryData(deviceKeys.product('p2'), {...product, customLink: 'https://second.example'});
    editor();
    change('unsaved.example');
    fireEvent.click(screen.getByRole('button', {name: 'Switch device'}));
    expect(screen.getByLabelText('Destination URL')).toHaveValue('https://second.example');
    await advance();
    expect(updateProduct).not.toHaveBeenCalled();
});
