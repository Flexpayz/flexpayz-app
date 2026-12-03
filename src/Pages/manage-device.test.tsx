import {createDeviceQueryClient} from "../query/client";
import {QueryClientProvider} from "@tanstack/react-query";
import {deviceKeys} from "../query/devices";
import {normalizeProduct} from "../firestore/schema/products";
import {act, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {MemoryRouter, Route, Routes} from "react-router-dom";
import {doc, getDoc, updateDoc} from "firebase/firestore";
import {useResetDevice} from "../useProductData";
import {FlexPayzThemeProvider} from "../theme";
import {ManageDevice} from "./manage-device";
import {Preview} from "../preview";
import {Languages} from "../languages";

jest.mock("../App", () => ({
    db: {},
    storage: {},
}));

jest.mock("firebase/firestore", () => ({
    doc: jest.fn((_db, ...path) => ({path: path.join('/')})),
    getDoc: jest.fn(),
    updateDoc: jest.fn(),
}));

jest.mock("../useProductData", () => ({
    useResetDevice: jest.fn(),
}));

const mockedDoc = doc as jest.MockedFunction<typeof doc>;
const mockedGetDoc = getDoc as jest.MockedFunction<typeof getDoc>;
const mockedUpdateDoc = updateDoc as jest.MockedFunction<typeof updateDoc>;
const mockedUseResetDevice = useResetDevice as jest.MockedFunction<typeof useResetDevice>;

const product = {
    name: "Midnight Ring",
    activated: true,
    unlockCode: "A7C9F2",
    preview: Preview.BUSINESS_CARD,
    visibleSections: [Preview.UPLOAD_FILE, Preview.BUSINESS_CARD, Preview.CUSTOM_LINK],
    publicPagePassword: "secret",
    publicPagePasswordActivated: true,
    previewLanguage: Languages.ENGLISH,
};

const permissions = {
    business_card: true,
    custom_link: true,
    upload_files: true,
    upload_video: true,
    upload_songs: true,
    baby_journal: true,
    adult_journal: true,
    animal_tag: true,
};

function snap(data: any, exists = true) {
    return {
        exists: () => exists,
        data: () => data,
    };
}

function renderWorkspace(initialEntry = "/manage-device?product_id=p1", client = createDeviceQueryClient()) {
    window.history.pushState({}, '', initialEntry);
    const view = render(
        <QueryClientProvider client={client}><FlexPayzThemeProvider>
            <MemoryRouter initialEntries={[initialEntry]}>
                <Routes>
                    <Route path="/manage-devices" element={<h1>My devices page</h1>}/>
                    <Route path="/manage-device" element={<ManageDevice/>}/>
                    <Route path="/manage-device/business-card" element={<h1>Business Card editor</h1>}/>
                    <Route path="/manage-device/custom-link" element={<h1>Custom Link editor</h1>}/>
                    <Route path="/manage-device/upload-files" element={<h1>Upload Files editor</h1>}/>
                    <Route path="/manage-device/upload-songs" element={<h1>Upload Songs editor</h1>}/>
                    <Route path="/manage-device/baby-journal" element={<h1>Baby Journal editor</h1>}/>
                    <Route path="/manage-device/adult-journal" element={<h1>Adult Journal editor</h1>}/>
                </Routes>
            </MemoryRouter>
        </FlexPayzThemeProvider></QueryClientProvider>
    );
    return {...view, client};
}

beforeEach(() => {
    jest.resetAllMocks();
    mockedDoc.mockImplementation((_db: any, ...path: string[]) => ({path: path.join('/')}) as any);
    mockedUpdateDoc.mockResolvedValue(undefined as any);
    mockedUseResetDevice.mockReturnValue(jest.fn().mockResolvedValue(undefined));
    mockedGetDoc.mockImplementation(async (ref: any) => {
        if (ref.path === "products/p1") return snap(product) as any;
        if (ref.path === "permissions/p1") return snap(permissions) as any;
        return snap(null, false) as any;
    });
});

describe("ManageDevice workspace", () => {
    it("renders the multiple-section overview and excludes Shared Contacts from public sections", async () => {
        renderWorkspace();

        expect(await screen.findByRole("heading", {name: "Overview"})).toBeInTheDocument();
        expect(screen.getByText("Opens an intermediary dashboard")).toBeInTheDocument();
        expect(screen.getByText("Business Card")).toBeInTheDocument();
        expect(screen.getByText("Custom Link")).toBeInTheDocument();
        expect(screen.getByText("Upload Files")).toBeInTheDocument();
        expect(screen.queryByText("Private utility—not part of the public experience.")).not.toBeInTheDocument();
        expect(screen.queryByRole("link", {name: "Preview dashboard"})).not.toBeInTheDocument();
    });

    it("filters content by permissions and saves visible sections in fixed order", async () => {
        mockedGetDoc.mockImplementation(async (ref: any) => {
            if (ref.path === "products/p1") return snap({...product, visibleSections: [Preview.BUSINESS_CARD]}) as any;
            if (ref.path === "permissions/p1") return snap({...permissions, upload_files: false}) as any;
            return snap(null, false) as any;
        });

        renderWorkspace("/manage-device?product_id=p1&tab=content");

        expect(await screen.findByRole("heading", {name: "Content"})).toBeInTheDocument();
        expect(screen.getByText("Business Card")).toBeInTheDocument();
        expect(screen.queryByText("Upload Files")).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", {name: "Manage"}));
        const dialog = await screen.findByRole("dialog");
        fireEvent.click(within(dialog).getByRole("checkbox", {name: /Custom Link/i}));
        fireEvent.click(within(dialog).getByRole("checkbox", {name: /Upload Video/i}));
        fireEvent.click(within(dialog).getByRole("button", {name: "Save visible sections"}));

        await waitFor(() => expect(mockedUpdateDoc).toHaveBeenCalledWith(
            {path: "products/p1"},
            {visibleSections: [Preview.BUSINESS_CARD, Preview.CUSTOM_LINK, Preview.UPLOAD_VIDEO], preview: Preview.BUSINESS_CARD}
        ));
        expect(await screen.findByText("Visible sections updated")).toBeInTheDocument();
    });

    it("shows the explicit zero-section state without falling back to preview", async () => {
        mockedGetDoc.mockImplementation(async (ref: any) => {
            if (ref.path === "products/p1") return snap({...product, preview: Preview.BUSINESS_CARD, visibleSections: []}) as any;
            if (ref.path === "permissions/p1") return snap(permissions) as any;
            return snap(null, false) as any;
        });

        renderWorkspace();

        expect(await screen.findByText("Choose what people see.")).toBeInTheDocument();
        expect(screen.getByText("Visitors see a branded “This device is not configured” message until a section is selected.")).toBeInTheDocument();
    });

    it("saves rename and disables global password protection", async () => {
        renderWorkspace("/manage-device?product_id=p1&tab=settings");

        expect(await screen.findByRole("heading", {name: "Settings"})).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText("Device name"), {target: {value: "Evening Ring"}});
        fireEvent.click(screen.getByRole("button", {name: "Save name"}));

        await waitFor(() => expect(mockedUpdateDoc).toHaveBeenCalledWith({path: "products/p1"}, {name: "Evening Ring"}));

        fireEvent.click(screen.getByLabelText("Global password protection"));

        await waitFor(() => expect(mockedUpdateDoc).toHaveBeenCalledWith({path: "products/p1"}, {publicPagePasswordActivated: false}));
    });

    it("saves product inactive state from the settings switch", async () => {
        renderWorkspace("/manage-device?product_id=p1&tab=settings");

        expect(await screen.findByRole("heading", {name: "Settings"})).toBeInTheDocument();
        fireEvent.click(screen.getByLabelText("Product active"));

        await waitFor(() => expect(mockedUpdateDoc).toHaveBeenCalledWith({path: "products/p1"}, {inactive: true}));
        expect(await screen.findByText("Product inactivated")).toBeInTheDocument();
    });

    it("saves French as the default public language", async () => {
        renderWorkspace("/manage-device?product_id=p1&tab=settings");

        expect(await screen.findByRole("heading", {name: "Settings"})).toBeInTheDocument();
        fireEvent.mouseDown(screen.getByRole("combobox", {name: "Public language"}));
        fireEvent.click(await screen.findByRole("option", {name: "FRENCH"}));

        await waitFor(() => expect(mockedUpdateDoc).toHaveBeenCalledWith({path: "products/p1"}, {previewLanguage: Languages.FRENCH}));
        expect(await screen.findByText("Default public language updated")).toBeInTheDocument();
    });

    it("saves product active state from the settings switch", async () => {
        mockedGetDoc.mockImplementation(async (ref: any) => {
            if (ref.path === "products/p1") return snap({...product, inactive: true}) as any;
            if (ref.path === "permissions/p1") return snap(permissions) as any;
            return snap(null, false) as any;
        });

        renderWorkspace("/manage-device?product_id=p1&tab=settings");

        expect(await screen.findByRole("heading", {name: "Settings"})).toBeInTheDocument();
        fireEvent.click(screen.getByLabelText("Product active"));

        await waitFor(() => expect(mockedUpdateDoc).toHaveBeenCalledWith({path: "products/p1"}, {inactive: false}));
        expect(await screen.findByText("Product activated")).toBeInTheDocument();
    });

    it("restores product active switch when status save fails", async () => {
        mockedUpdateDoc.mockRejectedValueOnce({code: "permission-denied"});

        renderWorkspace("/manage-device?product_id=p1&tab=settings");

        expect(await screen.findByRole("heading", {name: "Settings"})).toBeInTheDocument();
        const productActiveSwitch = screen.getByLabelText("Product active");
        expect(productActiveSwitch).toBeChecked();

        fireEvent.click(productActiveSwitch);

        await waitFor(() => expect(mockedUpdateDoc).toHaveBeenCalledWith({path: "products/p1"}, {inactive: true}));
        expect(await screen.findByText("You do not have permission to manage this device.")).toBeInTheDocument();
        expect(productActiveSwitch).toBeChecked();
    });

    it("requires exact reset confirmation before running reset", async () => {
        const reset = jest.fn().mockResolvedValue(undefined);
        mockedUseResetDevice.mockReturnValue(reset);

        renderWorkspace("/manage-device?product_id=p1&tab=settings");

        expect(await screen.findByRole("heading", {name: "Settings"})).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", {name: "Reset device"}));
        const dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByRole("button", {name: "Reset device"})).toBeDisabled();

        fireEvent.change(within(dialog).getByLabelText("Device name"), {target: {value: "midnight ring"}});
        expect(within(dialog).getByRole("button", {name: "Reset device"})).toBeDisabled();

        fireEvent.change(within(dialog).getByLabelText("Device name"), {target: {value: " Midnight Ring "}});
        fireEvent.click(within(dialog).getByRole("button", {name: "Reset device"}));

        await waitFor(() => expect(reset).toHaveBeenCalledTimes(1));
    });
});


it('returns to a cached workspace without a loading screen or extra product/permission reads', async () => {
    const first = renderWorkspace();
    await screen.findByRole('heading', {name: 'Overview'});
    expect(mockedGetDoc).toHaveBeenCalledTimes(2);
    first.unmount();
    renderWorkspace('/manage-device?product_id=p1', first.client);
    expect(screen.getByRole('heading', {name: 'Overview'})).toBeInTheDocument();
    expect(screen.queryByText('Loading device workspace')).not.toBeInTheDocument();
    expect(mockedGetDoc).toHaveBeenCalledTimes(2);
});

it('preserves an unsaved name and password when product data refreshes', async () => {
    const {client} = renderWorkspace('/manage-device?product_id=p1&tab=settings');
    await screen.findByRole('heading', {name: 'Settings'});
    fireEvent.change(screen.getByLabelText('Device name'), {target: {value: 'My draft'}});
    fireEvent.change(screen.getByLabelText('Public password'), {target: {value: 'Unsaved password'}});
    await act(async () => {
        client.setQueryData(deviceKeys.product('p1'), normalizeProduct({...product, name: 'Remote rename'}));
    });
    await waitFor(() => expect(screen.getAllByText('Remote rename').length).toBeGreaterThan(0));
    expect(screen.getByLabelText('Device name')).toHaveValue('My draft');
    expect(screen.getByLabelText('Public password')).toHaveValue('Unsaved password');
});

it('preserves the visible-section draft during a background refresh', async () => {
    const {client} = renderWorkspace('/manage-device?product_id=p1&tab=content');
    await screen.findByRole('heading', {name: 'Content'});
    fireEvent.click(screen.getByRole('button', {name: 'Manage'}));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('checkbox', {name: /Upload Video/i}));
    await act(async () => {
        client.setQueryData(deviceKeys.product('p1'), normalizeProduct({...product, visibleSections: [Preview.BUSINESS_CARD]}));
    });
    expect(within(dialog).getByRole('checkbox', {name: /Upload Video/i})).toHaveAttribute('aria-checked', 'true');
});

it('shows missing devices and allows retry after a load error', async () => {
    mockedGetDoc.mockRejectedValueOnce({code: 'permission-denied'});
    const view = renderWorkspace();
    expect(await screen.findByText('You do not have permission to manage this device.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    expect(await screen.findByRole('heading', {name: 'Overview'})).toBeInTheDocument();
    view.unmount();
    renderWorkspace('/manage-device?product_id=missing');
    expect(await screen.findByText('Device not found.')).toBeInTheDocument();
});


it('opens the business card editor through the router while retaining cached product data', async () => {
    const {client} = renderWorkspace();
    await screen.findByRole('heading', {name: 'Overview'});
    fireEvent.click(screen.getByRole('button', {name: 'Edit Business Card'}));
    expect(await screen.findByRole('heading', {name: 'Business Card editor'})).toBeInTheDocument();
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(expect.objectContaining({name: product.name}));
});


it('opens the custom link editor through the router while retaining cached product data', async () => {
    const {client} = renderWorkspace();
    await screen.findByRole('heading', {name: 'Overview'});
    fireEvent.click(screen.getByRole('button', {name: 'Edit Custom Link'}));
    expect(await screen.findByRole('heading', {name: 'Custom Link editor'})).toBeInTheDocument();
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(expect.objectContaining({name: product.name}));
});


it('opens the upload files editor through the router while retaining cached product data', async () => {
    const {client} = renderWorkspace();
    await screen.findByRole('heading', {name: 'Overview'});
    fireEvent.click(screen.getByRole('button', {name: 'Edit Upload Files'}));
    expect(await screen.findByRole('heading', {name: 'Upload Files editor'})).toBeInTheDocument();
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(expect.objectContaining({name: product.name}));
});


it('opens the baby journal editor through the router while retaining cached data', async () => {
    const client = createDeviceQueryClient();
    client.setQueryData(deviceKeys.product('p1'), normalizeProduct({...product, visibleSections: [Preview.BABY_JOURNAL]}));
    renderWorkspace('/manage-device?product_id=p1', client);
    await screen.findByRole('heading', {name: 'Overview'});
    fireEvent.click(screen.getAllByRole('button', {name: 'Edit Baby Journal'})[0]);
    expect(await screen.findByRole('heading', {name: 'Baby Journal editor'})).toBeInTheDocument();
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(expect.objectContaining({name: product.name}));
});

it('opens the adult journal editor through the router while retaining cached data', async () => {
    const client = createDeviceQueryClient();
    client.setQueryData(deviceKeys.product('p1'), normalizeProduct({...product, visibleSections: [Preview.ADULT_JOURNAL]}));
    renderWorkspace('/manage-device?product_id=p1', client);
    await screen.findByRole('heading', {name: 'Overview'});
    fireEvent.click(screen.getAllByRole('button', {name: 'Edit Adult Journal'})[0]);
    expect(await screen.findByRole('heading', {name: 'Adult Journal editor'})).toBeInTheDocument();
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(expect.objectContaining({name: product.name}));
});

it('opens the upload songs editor through the router while retaining cached data', async () => {
    const client = createDeviceQueryClient();
    client.setQueryData(deviceKeys.product('p1'), normalizeProduct({...product, visibleSections: [Preview.UPLOAD_SONGS]}));
    renderWorkspace('/manage-device?product_id=p1', client);
    await screen.findByRole('heading', {name: 'Overview'});
    fireEvent.click(screen.getAllByRole('button', {name: 'Edit Upload Songs'})[0]);
    expect(await screen.findByRole('heading', {name: 'Upload Songs editor'})).toBeInTheDocument();
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(expect.objectContaining({name: product.name}));
});
