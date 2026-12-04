import * as youtubeMetadata from "../youtube-video";
import * as productsRepository from "../firestore/repositories/products";
import {focusManager, QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {deviceKeys} from "../query/keys";
import {defaultProduct} from "../firestore/schema/products";
import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {MemoryRouter, useNavigate} from "react-router-dom";
import {doc, getDoc} from "firebase/firestore";
import {getDownloadURL, getMetadata, ref} from "firebase/storage";
import {FlexPayzThemeProvider} from "../theme";
import {MainContext} from "../contexts";
import {ShowProduct} from "./show-product";
import {Preview} from "../preview";
import {Languages} from "../languages";

jest.mock("../App", () => ({
    db: {},
    storage: {},
}));


jest.mock("../components/home-baby-journal-preview", () => ({
    ProfilePicturePreview: () => <div>Animal photo</div>,
}));

jest.mock("firebase/firestore", () => ({
    doc: jest.fn((_db, ...path) => ({path: path.join('/')})),
    getDoc: jest.fn(),
}));

jest.mock("firebase/storage", () => ({
    ref: jest.fn((_storage, path) => ({path})),
    getDownloadURL: jest.fn(),
    getMetadata: jest.fn(),
}));

const mockedGetDoc = getDoc as jest.MockedFunction<typeof getDoc>;
const mockedGetDownloadURL = getDownloadURL as jest.MockedFunction<typeof getDownloadURL>;

function snap(data: any, exists = true) {
    return {
        exists: () => exists,
        data: () => data,
    };
}

function renderPublicPage(initialEntry: string) {
    window.history.pushState({}, "", initialEntry);
    return render(
        <FlexPayzThemeProvider>
            <MainContext.Provider value={{db: {}}}>
                <MemoryRouter initialEntries={[initialEntry]}>
                    <NavigationProbe/><ShowProduct/>
                </MemoryRouter>
            </MainContext.Provider>
        </FlexPayzThemeProvider>
    );
}

beforeEach(() => {
    jest.resetAllMocks();
    window.localStorage.clear();
    (doc as jest.MockedFunction<typeof doc>).mockImplementation((_db: any, ...path: string[]) => ({path: path.join('/')}) as any);
    (ref as jest.MockedFunction<typeof ref>).mockImplementation((_storage: any, path?: string) => ({path}) as any);
    mockedGetDownloadURL.mockRejectedValue({code: "storage/object-not-found"});
});

describe("ShowProduct public i18n", () => {
    it("uses the owner default language on the password gate", async () => {
        mockedGetDoc.mockResolvedValue(snap({
            name: "Protected Ring",
            activated: true,
            inactive: false,
            preview: Preview.BUSINESS_CARD,
            visibleSections: [Preview.BUSINESS_CARD],
            publicPagePasswordActivated: true,
            publicPagePassword: "secret",
            previewLanguage: Languages.SWEDISH,
        }) as any);

        renderPublicPage("/show-product?product_id=p1");

        expect(await screen.findByRole("heading", {name: "Ange lösenord"})).toBeInTheDocument();
        expect(screen.getByLabelText("Lösenord")).toBeInTheDocument();
    });

    it("lets the URL language override local owner defaults on the dashboard", async () => {
        mockedGetDoc.mockResolvedValue(snap({
            name: "Travel Ring",
            activated: true,
            inactive: false,
            preview: Preview.BUSINESS_CARD,
            visibleSections: [Preview.BUSINESS_CARD, Preview.UPLOAD_FILE],
            publicPagePasswordActivated: false,
            publicPagePassword: "",
            previewLanguage: Languages.ENGLISH,
        }) as any);

        renderPublicPage("/show-product?product_id=p1&lang=fr");

        expect(await screen.findByText("Choisissez ce que vous voulez ouvrir.")).toBeInTheDocument();
        expect(screen.getByText("Carte de visite")).toBeInTheDocument();
        expect(screen.getByLabelText("Langue de la page publique")).toHaveValue(Languages.FRENCH);
    });

    it("shows an unavailable state when an anonymous public read is rejected", async () => {
        const errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
        mockedGetDoc.mockRejectedValue({code: "permission-denied"});

        renderPublicPage("/show-product?product_id=p1");

        expect(await screen.findByRole("heading", {name: "This public page is unavailable."})).toBeInTheDocument();
        expect(screen.getByText("The device could not be opened. Check the link or try again later.")).toBeInTheDocument();
        errorSpy.mockRestore();
    });
});


function NavigationProbe() {
    const navigate = useNavigate();
    return <button onClick={() => navigate('/show-product?product_id=p2')}>Switch public device</button>;
}
const publicProduct = {...defaultProduct, activated: true, name: 'Public ring', firstName: 'Ada', lastName: 'Lovelace',
    visibleSections: [Preview.BUSINESS_CARD, Preview.UPLOAD_FILE], previewLanguage: Languages.ENGLISH};
async function focusRefresh() {
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 31_000);
    await act(async () => {focusManager.setFocused(false); focusManager.setFocused(true);});
    clock.mockRestore();
}
afterEach(() => {focusManager.setFocused(undefined); jest.restoreAllMocks();});

it('reuses the public product and images between dashboard and business card', async () => {
    mockedGetDoc.mockResolvedValue(snap(publicProduct) as any);
    renderPublicPage('/show-product?product_id=p1');
    await screen.findByText('Choose what you want to open.');
    expect(mockedGetDownloadURL).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('link', {name: /Business Card/}));
    await screen.findByRole('heading', {name: 'Ada Lovelace'});
    await waitFor(() => expect(mockedGetDownloadURL).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', {name: 'Back to content dashboard'}));
    await screen.findByText('Choose what you want to open.');
    fireEvent.click(screen.getByRole('link', {name: /Business Card/}));
    await screen.findByRole('heading', {name: 'Ada Lovelace'});
    expect(mockedGetDoc).toHaveBeenCalledTimes(1);
    expect(mockedGetDownloadURL).toHaveBeenCalledTimes(2);
});
it('keeps one password gate across dashboard/card navigation and relocks on password changes', async () => {
    mockedGetDoc.mockResolvedValue(snap({...publicProduct, publicPagePasswordActivated: true, publicPagePassword: 'secret'}) as any);
    renderPublicPage('/show-product?product_id=p1');
    fireEvent.change(await screen.findByLabelText('Password'), {target: {value: 'secret'}});
    fireEvent.click(await screen.findByRole('link', {name: /Business Card/}));
    await screen.findByRole('heading', {name: 'Ada Lovelace'});
    mockedGetDoc.mockResolvedValue(snap({...publicProduct, publicPagePasswordActivated: true, publicPagePassword: 'changed'}) as any);
    await focusRefresh();
    await screen.findByLabelText('Password');
    expect(screen.queryByRole('heading', {name: 'Ada Lovelace'})).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Password'), {target: {value: 'changed'}});
    await screen.findByRole('heading', {name: 'Ada Lovelace'});
});
it('hides cached content on a rejected refresh and retries', async () => {
    mockedGetDoc.mockResolvedValue(snap(publicProduct) as any);
    renderPublicPage('/show-product?product_id=p1');
    await screen.findByText('Choose what you want to open.');
    mockedGetDoc.mockRejectedValueOnce({code: 'permission-denied'});
    await focusRefresh();
    await screen.findByRole('heading', {name: 'This public page is unavailable.'});
    expect(screen.queryByRole('link', {name: /Business Card/})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    await screen.findByText('Choose what you want to open.');
});
it('refreshes public data on focus and honors newly inactive products', async () => {
    mockedGetDoc.mockResolvedValue(snap(publicProduct) as any);
    renderPublicPage('/show-product?product_id=p1');
    await screen.findByRole('heading', {name: 'Public ring'});
    mockedGetDoc.mockResolvedValue(snap({...publicProduct, name: 'Updated ring'}) as any);
    await focusRefresh();
    await screen.findByRole('heading', {name: 'Updated ring'});
    mockedGetDoc.mockResolvedValue(snap({...publicProduct, inactive: true}) as any);
    // The previous fetch timestamp is ahead of real time after the clock spy.
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 62_000);
    await act(async () => {focusManager.setFocused(false); focusManager.setFocused(true);});
    await screen.findByRole('heading', {name: 'This device is inactive.'});
    clock.mockRestore();
});
it.each([{sections: []}, {sections: [Preview.BUSINESS_CARD]}])('preserves empty/single-section routing: $sections', async ({sections}) => {
    mockedGetDoc.mockResolvedValue(snap({...publicProduct, visibleSections: sections}) as any);
    renderPublicPage('/show-product?product_id=p1');
    await screen.findByRole('heading', {name: sections.length ? 'Ada Lovelace' : 'This device is not configured.'});
    expect(screen.queryByText('Choose what you want to open.')).not.toBeInTheDocument();
});
it('does not consume authenticated editor cache entries', async () => {
    const ownerClient = new QueryClient();
    ownerClient.setQueryData(deviceKeys.product('p1'), {...publicProduct, name: 'Private editor cache'});
    mockedGetDoc.mockResolvedValue(snap(publicProduct) as any);
    window.history.pushState({}, '', '/show-product?product_id=p1');
    render(<QueryClientProvider client={ownerClient}><FlexPayzThemeProvider><MemoryRouter initialEntries={['/show-product?product_id=p1']}><ShowProduct/></MemoryRouter></FlexPayzThemeProvider></QueryClientProvider>);
    await screen.findByRole('heading', {name: 'Public ring'});
    expect(mockedGetDoc).toHaveBeenCalledTimes(1);
    ownerClient.clear();
});
it('switches product IDs without showing the previous product or retaining its unlock', async () => {
    mockedGetDoc.mockResolvedValue(snap({...publicProduct, publicPagePasswordActivated: true, publicPagePassword: 'secret'}) as any);
    renderPublicPage('/show-product?product_id=p1');
    fireEvent.change(await screen.findByLabelText('Password'), {target: {value: 'secret'}});
    await screen.findByRole('heading', {name: 'Public ring'});
    fireEvent.click(screen.getByRole('button', {name: 'Switch public device'}));
    await screen.findByLabelText('Password');
    expect(screen.queryByRole('heading', {name: 'Public ring'})).not.toBeInTheDocument();
    expect(mockedGetDoc).toHaveBeenCalledTimes(2);
});
it('retains cached images after refresh errors and translates retry', async () => {
    mockedGetDoc.mockResolvedValue(snap({...publicProduct, visibleSections: [Preview.BUSINESS_CARD]}) as any);
    mockedGetDownloadURL.mockResolvedValue('https://files.example/photo.png');
    renderPublicPage('/show-product?product_id=p1&lang=fr');
    await screen.findByRole('heading', {name: 'Ada Lovelace'});
    await waitFor(() => expect(mockedGetDownloadURL).toHaveBeenCalledTimes(2));
    mockedGetDownloadURL.mockRejectedValue({code: 'storage/unauthorized'});
    await focusRefresh();
    await screen.findByText('Certaines images n’ont pas pu être actualisées.');
    expect(screen.getByRole('button', {name: 'Réessayer'})).toBeInTheDocument();
    expect(document.querySelector('img[src="https://files.example/photo.png"]')).toBeInTheDocument();
});


it('preserves contact drafts during focus refresh and retries failed submissions explicitly', async () => {
    const send = jest.spyOn(productsRepository, 'addSharedContact').mockRejectedValueOnce({code: 'unavailable'}).mockResolvedValue(undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedGetDoc.mockResolvedValue(snap({...publicProduct, visibleSections: [Preview.BUSINESS_CARD]}) as any);
    renderPublicPage('/show-product?product_id=p1');
    fireEvent.click(await screen.findByRole('button', {name: /Share your details/}));
    fireEvent.change(screen.getByLabelText('Full name'), {target: {value: 'Visitor'}});
    fireEvent.change(screen.getByLabelText('Email'), {target: {value: 'visitor@example.com'}});
    fireEvent.click(screen.getByRole('checkbox'));
    await focusRefresh();
    expect(screen.getByLabelText('Full name')).toHaveValue('Visitor');
    fireEvent.click(screen.getByRole('button', {name: 'Send details'}));
    await screen.findByText('Could not send details. Try again.');
    expect(send).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Email')).toHaveValue('visitor@example.com');
    fireEvent.click(screen.getByRole('button', {name: 'Send details'}));
    await screen.findByText('Your contact details were sent successfully.');
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith('p1', expect.objectContaining({name: 'Visitor', email: 'visitor@example.com', consentAccepted: true}));
});


it.each([Preview.UPLOAD_FILE, Preview.UPLOAD_SONGS, Preview.UPLOAD_VIDEO])('gates media reads and reuses dashboard navigation for %s', async (section) => {
    const video = jest.spyOn(youtubeMetadata, 'fetchYouTubeMetadata').mockResolvedValue({title: 'Test video', authorName: 'Author', thumbnailUrl: 'https://files.example/poster.jpg', source: 'oembed'});
    (getMetadata as jest.Mock).mockRejectedValue({code: 'storage/object-not-found'});
    mockedGetDoc.mockResolvedValue(snap({...publicProduct, visibleSections: [Preview.BUSINESS_CARD, section], youtubeLink: 'https://youtu.be/abcdefghijk', publicPagePasswordActivated: true, publicPagePassword: 'secret'}) as any);
    renderPublicPage(`/show-product?product_id=p1&section=${section}&from=dashboard`);
    await screen.findByLabelText('Password');
    expect(getMetadata).not.toHaveBeenCalled(); expect(video).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Password'), {target: {value: 'secret'}});
    await waitFor(() => expect(section === Preview.UPLOAD_VIDEO ? video : getMetadata).toHaveBeenCalled());
    const reads = (getMetadata as jest.Mock).mock.calls.length;
    fireEvent.click(screen.getByRole('button', {name: 'Back to content dashboard'}));
    await screen.findByText('Choose what you want to open.');
    const label = section === Preview.UPLOAD_FILE ? /Upload Files/ : section === Preview.UPLOAD_SONGS ? /Upload Songs/ : /Upload Video/;
    fireEvent.click(screen.getByRole('link', {name: label}));
    await screen.findByRole('button', {name: 'Back to content dashboard'});
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(mockedGetDoc).toHaveBeenCalledTimes(1);
    expect(getMetadata).toHaveBeenCalledTimes(reads);
    if (section === Preview.UPLOAD_VIDEO) expect(video).toHaveBeenCalledTimes(1);
});

it.each([Preview.BABY_JOURNAL, Preview.ADULT_JOURNAL, Preview.ANIMAL_TAG])('gates journal reads and caches dashboard navigation for %s', async section => {
    const journalPath = section === Preview.BABY_JOURNAL ? 'baby_journals/p1' : section === Preview.ADULT_JOURNAL ? 'adult_journals/p1' : 'animal_tag/p1';
    mockedGetDoc.mockImplementation(async (reference: any) => snap(reference.path === journalPath ? {name: 'Public journal'} : {
        ...publicProduct, visibleSections: [Preview.BUSINESS_CARD, section], publicPagePasswordActivated: true, publicPagePassword: 'secret',
    }) as any);
    renderPublicPage(`/show-product?product_id=p1&section=${section}&from=dashboard`);
    await screen.findByLabelText('Password');
    expect(mockedGetDoc).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText('Password'), {target: {value: 'secret'}});
    await screen.findAllByText('Public journal');
    fireEvent.click(screen.getAllByRole('button', {name: 'Back to content dashboard'})[0]);
    await screen.findByText('Choose what you want to open.');
    fireEvent.click(screen.getByRole('link', {name: section === Preview.BABY_JOURNAL ? /Baby Journal/ : section === Preview.ADULT_JOURNAL ? /Adult Journal/ : /Animal Tag/}));
    await screen.findAllByText('Public journal');
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(mockedGetDoc).toHaveBeenCalledTimes(2);
});

describe('public custom link queries', () => {
    function redirectTimers() {
        const timer = window.setTimeout as unknown as jest.Mock;
        return timer.mock.calls.flatMap((call, index) => call[1] === 900 ? [timer.mock.results[index].value] : []);
    }
    async function refreshLink() {
        jest.setSystemTime(Date.now() + 31_000);
        await act(async () => {focusManager.setFocused(false); focusManager.setFocused(true);});
    }
    beforeEach(() => {
        jest.useFakeTimers();
        jest.spyOn(window, 'setTimeout');
        jest.spyOn(window, 'clearTimeout');
    });
    afterEach(() => {jest.useRealTimers();});
    it('gates redirects and reuses the query and unlock across dashboard navigation', async () => {
        mockedGetDoc.mockResolvedValue(snap({...publicProduct, visibleSections: [Preview.BUSINESS_CARD, Preview.CUSTOM_LINK],
            customLink: 'https://destination.example', publicPagePasswordActivated: true, publicPagePassword: 'secret'}) as any);
        renderPublicPage(`/show-product?product_id=p1&section=${Preview.CUSTOM_LINK}&from=dashboard`);
        await screen.findByLabelText('Password');
        expect(redirectTimers()).toHaveLength(0);
        fireEvent.change(screen.getByLabelText('Password'), {target: {value: 'secret'}});
        await screen.findByRole('button', {name: /Open.*now/});
        expect(redirectTimers()).toHaveLength(1);
        fireEvent.click(screen.getByRole('button', {name: 'Back to content dashboard'}));
        await screen.findByText('Choose what you want to open.');
        expect(window.clearTimeout).toHaveBeenCalledWith(redirectTimers()[0]);
        fireEvent.click(screen.getByRole('link', {name: /Custom Link/}));
        await screen.findByRole('button', {name: /Open.*now/});
        expect(mockedGetDoc).toHaveBeenCalledTimes(1);
        expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
        expect(redirectTimers()).toHaveLength(2);
    });
    it('refreshes destinations on focus without restarting an unchanged redirect', async () => {
        const product = {...publicProduct, visibleSections: [Preview.CUSTOM_LINK], customLink: 'https://first.example'};
        mockedGetDoc.mockResolvedValue(snap(product) as any);
        renderPublicPage('/show-product?product_id=p1');
        await screen.findByRole('heading', {name: 'first.example'});
        await refreshLink();
        await waitFor(() => expect(mockedGetDoc).toHaveBeenCalledTimes(2));
        expect(redirectTimers()).toHaveLength(1);
        mockedGetDoc.mockResolvedValue(snap({...product, customLink: 'https://second.example'}) as any);
        await refreshLink();
        await screen.findByRole('heading', {name: 'second.example'});
        expect(window.clearTimeout).toHaveBeenCalledWith(redirectTimers()[0]);
        expect(redirectTimers()).toHaveLength(2);
        mockedGetDoc.mockRejectedValue({code: 'permission-denied'});
        await refreshLink();
        await screen.findByRole('button', {name: 'Retry'});
        expect(screen.queryByRole('button', {name: /Open.*now/})).not.toBeInTheDocument();
        expect(window.clearTimeout).toHaveBeenCalledWith(redirectTimers()[1]);
    });
    it('refetches invalid links with translated retry and opens a corrected destination', async () => {
        const product = {...publicProduct, visibleSections: [Preview.CUSTOM_LINK], customLink: 'javascript:alert(1)'};
        mockedGetDoc.mockResolvedValue(snap(product) as any);
        renderPublicPage('/show-product?product_id=p1&lang=fr');
        await screen.findByRole('heading', {name: 'Impossible d’ouvrir ce lien'});
        expect(redirectTimers()).toHaveLength(0);
        mockedGetDoc.mockResolvedValue(snap({...product, customLink: 'https://corrected.example'}) as any);
        fireEvent.click(screen.getByRole('button', {name: /Réessayer/}));
        await screen.findByRole('heading', {name: 'corrected.example'});
        expect(mockedGetDoc).toHaveBeenCalledTimes(2);
        expect(redirectTimers()).toHaveLength(1);
    });
});
