import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {focusManager, onlineManager, QueryClient} from '@tanstack/react-query';
import {MemoryRouter, Route, Routes, useLocation, useNavigate} from 'react-router-dom';
import {SerialNumberRedirect} from './serial-number-redirect';
import {getSerialNumber} from '../firestore/repositories/serialNumbers';
import {normalizeSerialNumber} from '../firestore/schema/serialNumbers';
import {getSerialDestination, serialNumberOptions} from '../query/serialNumber';
import {FlexPayzThemeProvider} from '../theme';

jest.mock('../firestore/repositories/serialNumbers', () => ({getSerialNumber: jest.fn()}));
const record = (id: string) => ({id: 'serial', data: normalizeSerialNumber({productID: id})});
function Probe() {
    const navigate = useNavigate(); const {search} = useLocation();
    return <><output data-testid="search">{search}</output><button onClick={() => navigate('/redirect?serialNumber=second')}>Second serial</button></>;
}
function page(entry = '/redirect?serialNumber=first') {
    window.history.replaceState({}, '', entry);
    return render(<FlexPayzThemeProvider><MemoryRouter initialEntries={[entry]}><Probe/><Routes>
        <Route path="/redirect" element={<SerialNumberRedirect/>}/>
        <Route path="/show-product" element={<h1>Public product</h1>}/>
    </Routes></MemoryRouter></FlexPayzThemeProvider>);
}
beforeEach(() => {jest.resetAllMocks(); window.localStorage.clear(); (getSerialNumber as jest.Mock).mockResolvedValue(record('p1'));});
afterEach(() => {focusManager.setFocused(undefined); onlineManager.setOnline(true); jest.restoreAllMocks();});
it('looks up a serial and replaces the route with its encoded product ID', async () => {
    (getSerialNumber as jest.Mock).mockResolvedValue(record('product / one')); page();
    expect(screen.getByText('Loading public page')).toBeInTheDocument();
    await screen.findByRole('heading', {name: 'Public product'});
    expect(screen.getByTestId('search')).toHaveTextContent('?product_id=product%20%2F%20one');
    expect(getSerialNumber).toHaveBeenCalledTimes(1);
});
it.each([
    {entry: '/redirect', data: null, text: 'No serial number was provided.'},
    {entry: '/redirect?serialNumber=first', data: null, text: 'This serial number was not found.'},
    {entry: '/redirect?serialNumber=first', data: record(''), text: 'This serial number is not linked to a product.'},
])('distinguishes $text', async ({entry, data, text}) => {
    (getSerialNumber as jest.Mock).mockResolvedValue(data); page(entry); await screen.findByText(text);
    expect(screen.queryByRole('button', {name: 'Retry'})).not.toBeInTheDocument();
    expect(getSerialNumber).toHaveBeenCalledTimes(entry === '/redirect' ? 0 : 1);
});
it('retries failures explicitly without focus or reconnect refetches', async () => {
    (getSerialNumber as jest.Mock).mockRejectedValue(new Error('offline')); page();
    await screen.findByText('Could not open this device. Please try again.');
    await act(async () => {focusManager.setFocused(false); focusManager.setFocused(true); onlineManager.setOnline(false); onlineManager.setOnline(true);});
    expect(getSerialNumber).toHaveBeenCalledTimes(1);
    (getSerialNumber as jest.Mock).mockResolvedValue(record('p1')); fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    await screen.findByRole('heading', {name: 'Public product'}); expect(getSerialNumber).toHaveBeenCalledTimes(2);
});
it('ignores a previous serial response after the URL changes', async () => {
    let resolve!: (value: ReturnType<typeof record>) => void;
    (getSerialNumber as jest.Mock).mockImplementationOnce(() => new Promise(done => {resolve = done;})).mockResolvedValueOnce(null);
    page(); await waitFor(() => expect(getSerialNumber).toHaveBeenCalledWith('first'));
    fireEvent.click(screen.getByRole('button', {name: 'Second serial'})); await screen.findByText('This serial number was not found.');
    await act(async () => resolve(record('wrong-product')));
    expect(screen.queryByRole('heading', {name: 'Public product'})).not.toBeInTheDocument();
    expect(screen.getByTestId('search')).toHaveTextContent('?serialNumber=second');
});
it('translates lookup failures', async () => {
    (getSerialNumber as jest.Mock).mockRejectedValue(new Error('offline')); page('/redirect?serialNumber=first&lang=fr');
    await screen.findByText('Impossible d’ouvrir cet appareil. Veuillez réessayer.');
    expect(screen.getByRole('button', {name: 'Réessayer'})).toBeInTheDocument();
});
it('deduplicates concurrent lookups and reuses fresh results', async () => {
    const client = new QueryClient();
    await Promise.all([client.fetchQuery(serialNumberOptions('first')), client.fetchQuery(serialNumberOptions('first'))]);
    await client.fetchQuery(serialNumberOptions('first'));
    expect(getSerialNumber).toHaveBeenCalledTimes(1); client.clear();
});
it('preserves external templates and the Sanitas fallback', () => {
    expect(getSerialDestination(normalizeSerialNumber({productID: 'a/b', type: 'sanitas-payment-ring'}))).toEqual({external: true, url: 'https://app.sanitas.org.ro/show/dashboard?product_id=a%2Fb'});
    expect(getSerialDestination(normalizeSerialNumber({productID: 'a/b', type: 'sanitas-payment-ring', redirectUrl: 'https://example.com/{productID}/show'}))).toEqual({external: true, url: 'https://example.com/a%2Fb/show'});
    expect(getSerialDestination(normalizeSerialNumber({}))).toBeNull();
});
