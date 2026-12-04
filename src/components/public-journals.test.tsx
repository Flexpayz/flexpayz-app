import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {QueryClient, QueryClientProvider, focusManager} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {BabyJournalPreview} from './baby-journal-preview';
import {AdultJournalPreview} from './adult-journal-preview';
import {getBabyJournal, getAdultJournal} from '../firestore/repositories/journals';
import {normalizeBabyJournal} from '../baby-journal';
import {normalizeAdultJournal} from '../adult-journal';
import {PublicLanguageProvider} from '../public-i18n';
import {FlexPayzThemeProvider} from '../theme';

jest.mock('../firestore/repositories/journals', () => ({getBabyJournal: jest.fn(), getAdultJournal: jest.fn()}));
let client: QueryClient;
function page(kind: string, id = 'p1') {
    return <QueryClientProvider client={client}><FlexPayzThemeProvider><MemoryRouter><PublicLanguageProvider productId={id}>
        {kind === 'baby' ? <BabyJournalPreview key={id} productId={id}/> : <AdultJournalPreview key={id} productId={id}/>}
    </PublicLanguageProvider></MemoryRouter></FlexPayzThemeProvider></QueryClientProvider>;
}
async function refresh() {
    await act(async () => {
        await client.invalidateQueries({refetchType: 'none'});
        focusManager.setFocused(false); focusManager.setFocused(true);
    });
}
beforeEach(() => {
    jest.resetAllMocks(); window.localStorage.clear(); window.history.replaceState({}, '', '/show-product?product_id=p1');
    client = new QueryClient({defaultOptions: {queries: {staleTime: 30_000, retry: false}}});
    (getBabyJournal as jest.Mock).mockResolvedValue(normalizeBabyJournal({name: 'Baby One'}));
    (getAdultJournal as jest.Mock).mockResolvedValue(normalizeAdultJournal({name: 'Adult One'}));
});
afterEach(() => {client.clear(); focusManager.setFocused(undefined); jest.restoreAllMocks();});
it.each(['baby', 'adult'])('caches %s journal remounts and refreshes on focus without resetting tabs', async kind => {
    const read = (kind === 'baby' ? getBabyJournal : getAdultJournal) as jest.Mock;
    const normalize = kind === 'baby' ? normalizeBabyJournal : normalizeAdultJournal;
    const view = render(page(kind));
    await waitFor(() => expect(screen.getAllByText(kind === 'baby' ? 'Baby One' : 'Adult One').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByRole('tab', {name: 'Home'})[0]);
    read.mockResolvedValue(normalize({name: 'Updated journal'}));
    await refresh();
    await waitFor(() => expect(screen.getAllByText('Updated journal').length).toBeGreaterThan(0));
    expect(screen.getAllByRole('tab', {name: 'Home'})[0]).toHaveAttribute('aria-selected', 'true');
    view.unmount(); render(page(kind));
    expect(screen.getAllByText('Updated journal').length).toBeGreaterThan(0);
    expect(read).toHaveBeenCalledTimes(2);
});
it.each(['baby', 'adult'])('hides %s cached journal on failed refresh and retries', async kind => {
    const read = (kind === 'baby' ? getBabyJournal : getAdultJournal) as jest.Mock;
    const normalize = kind === 'baby' ? normalizeBabyJournal : normalizeAdultJournal;
    render(page(kind));
    await screen.findAllByText(kind === 'baby' ? 'Baby One' : 'Adult One');
    read.mockRejectedValue({code: 'permission-denied'});
    await refresh();
    await screen.findByRole('button', {name: 'Retry'});
    expect(screen.queryByText(kind === 'baby' ? 'Baby One' : 'Adult One')).not.toBeInTheDocument();
    read.mockResolvedValue(normalize({name: 'Recovered journal'}));
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    await screen.findAllByText('Recovered journal');
});
it.each(['baby', 'adult'])('isolates %s journals by product and does not read a missing ID', async kind => {
    const read = (kind === 'baby' ? getBabyJournal : getAdultJournal) as jest.Mock;
    const view = render(page(kind));
    await screen.findAllByText(kind === 'baby' ? 'Baby One' : 'Adult One');
    read.mockImplementation(() => new Promise(() => {}));
    view.rerender(page(kind, 'p2'));
    expect(screen.queryByText(kind === 'baby' ? 'Baby One' : 'Adult One')).not.toBeInTheDocument();
    await waitFor(() => expect(read).toHaveBeenLastCalledWith('p2'));
    view.rerender(page(kind, ''));
    expect(screen.getByRole('button', {name: 'Retry'})).toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(2);
});
