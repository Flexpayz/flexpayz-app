import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {focusManager, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter, Route, Routes, useNavigate} from 'react-router-dom';
import {SharedContacts} from './shared-contacts';
import {createDeviceQueryClient} from '../query/client';
import {deviceKeys} from '../query/keys';
import {defaultProduct} from '../firestore/schema/products';
import {getProduct, updateProduct} from '../firestore/repositories/products';
import {FlexPayzThemeProvider} from '../theme';

jest.mock('../App', () => ({storage: {}, db: {}}));
jest.mock('../firestore/repositories/products', () => ({getProduct: jest.fn(), updateProduct: jest.fn()}));
jest.mock('../firestore/repositories/permissions', () => ({getPermissions: jest.fn()}));
jest.mock('../firestore/repositories/users', () => ({getUserProfile: jest.fn()}));
const alice = {name: 'Alice', email: 'alice@example.com', phone: '123', date: 1700000000000};
const bob = {name: 'Bob', email: 'bob@example.com', phone: '456', date: 1700000000001};
const product = {...defaultProduct, name: 'My ring', sharedContacts: [alice, bob]};
let client: ReturnType<typeof createDeviceQueryClient>;
function Navigation() {
    const navigate = useNavigate();
    return <><button onClick={() => navigate('/manage-device/shared-contacts?product_id=p2')}>Switch device</button>
        <button onClick={() => navigate('/manage-device/shared-contacts?product_id=p1')}>Contacts</button></>;
}
function page(cached = true, id = 'p1') {
    if (cached) client.setQueryData(deviceKeys.product('p1'), product);
    client.setQueryData(deviceKeys.list('owner'), [{id: 'p1', ...product}]);
    return render(<QueryClientProvider client={client}><FlexPayzThemeProvider><MemoryRouter initialEntries={['/manage-device/shared-contacts?product_id=' + id]}>
        <Navigation/><Routes><Route path="/manage-device/shared-contacts" element={<SharedContacts/>}/>
        <Route path="/manage-device" element={<h1>Workspace</h1>}/></Routes>
    </MemoryRouter></FlexPayzThemeProvider></QueryClientProvider>);
}
async function refresh() {
    await act(async () => {await client.invalidateQueries({refetchType: 'none'}); focusManager.setFocused(false); focusManager.setFocused(true);});
}
function selectAlice() {fireEvent.click(screen.getByRole('button', {name: 'Delete Alice'}));}
beforeEach(() => {
    jest.resetAllMocks(); client = createDeviceQueryClient();
    (getProduct as jest.Mock).mockResolvedValue(product);
    (updateProduct as jest.Mock).mockResolvedValue(undefined);
});
afterEach(() => {client.clear(); focusManager.setFocused(undefined); jest.restoreAllMocks();});
it('reuses cached contacts across workspace navigation', async () => {
    page(); expect(screen.getByText('Alice')).toBeInTheDocument(); expect(getProduct).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Back to device workspace'}));
    expect(screen.getByRole('heading', {name: 'Workspace'})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Contacts'}));
    expect(screen.getByText('Alice')).toBeInTheDocument(); expect(getProduct).not.toHaveBeenCalled();
});
it('loads, retries initial failures and retains contacts on background failures', async () => {
    (getProduct as jest.Mock).mockRejectedValue(new Error('offline')); page(false);
    expect(screen.getByText('Loading shared contacts')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', {name: 'Retry'}));
    await waitFor(() => expect(getProduct).toHaveBeenCalledTimes(2));
    (getProduct as jest.Mock).mockResolvedValue(product);
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    await screen.findByText('Alice');
    (getProduct as jest.Mock).mockRejectedValue(new Error('offline')); await refresh();
    await screen.findByText(/Previously loaded contacts/); expect(screen.getByText('Alice')).toBeInTheDocument();
});
it.each(['missing-id', 'missing-product', 'empty'])('handles %s', async state => {
    (getProduct as jest.Mock).mockResolvedValue(state === 'empty' ? {...product, sharedContacts: []} : null);
    page(false, state === 'missing-id' ? '' : 'p1');
    await screen.findByText(state === 'empty' ? 'No shared contacts yet' : 'Device not found.');
    if (state === 'missing-id') expect(getProduct).not.toHaveBeenCalled();
});
it('deletes the confirmed contact after a focus refresh reorders and adds contacts', async () => {
    page(); selectAlice();
    const carol = {...bob, name: 'Carol'};
    (getProduct as jest.Mock).mockResolvedValue({...product, sharedContacts: [carol, bob, alice]}); await refresh();
    await screen.findByText('Carol');
    fireEvent.click(screen.getByRole('button', {name: 'Delete contact'}));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(updateProduct).toHaveBeenCalledWith('p1', {sharedContacts: [carol, bob]});
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual({...product, sharedContacts: [carol, bob]});
    expect(client.getQueryData(deviceKeys.list('owner'))).toEqual([{id: 'p1', ...product, sharedContacts: [carol, bob]}]);
});
it.each([{contacts: []}, {contacts: [alice, alice]}])('cancels deletion if the target disappeared or became ambiguous: %j', async ({contacts}) => {
    page(); selectAlice();
    await act(async () => {client.setQueryData(deviceKeys.product('p1'), {...product, sharedContacts: contacts});});
    fireEvent.click(screen.getByRole('button', {name: 'Delete contact'}));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText(/Please select a contact again/)).toBeInTheDocument();
    expect(updateProduct).not.toHaveBeenCalled();
});
it('blocks duplicate submissions, preserves failed confirmation and allows explicit retry', async () => {
    let reject!: (error: Error) => void;
    (updateProduct as jest.Mock).mockImplementationOnce(() => new Promise((_resolve, fail) => {reject = fail;}));
    page(); selectAlice(); const button = screen.getByRole('button', {name: 'Delete contact'});
    fireEvent.click(button); fireEvent.click(button);
    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', {name: 'Deleting…'})).toBeDisabled();
    await act(async () => reject(new Error('offline')));
    await screen.findByText('Contact could not be deleted. Please try again.');
    expect(screen.getByText('Alice')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Delete contact'}));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(updateProduct).toHaveBeenCalledTimes(2);
});
it('resets selection and errors when switching products', async () => {
    page(); selectAlice();
    (getProduct as jest.Mock).mockResolvedValue({...product, sharedContacts: []});
    fireEvent.click(screen.getByRole('button', {name: 'Switch device'}));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await screen.findByText('No shared contacts yet');
    expect(getProduct).toHaveBeenLastCalledWith('p2');
});
it('keeps vCard export working', () => {
    const create = jest.fn(() => 'blob:contact'); const revoke = jest.fn();
    Object.defineProperty(URL, 'createObjectURL', {configurable: true, value: create});
    Object.defineProperty(URL, 'revokeObjectURL', {configurable: true, value: revoke});
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    page(); fireEvent.click(screen.getAllByRole('button', {name: 'Save vCard'})[0]);
    expect(create).toHaveBeenCalledWith(expect.any(File)); expect(click).toHaveBeenCalledTimes(1); expect(revoke).toHaveBeenCalledWith('blob:contact');
});
