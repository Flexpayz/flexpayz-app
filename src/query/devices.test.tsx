import {act, renderHook, waitFor} from '@testing-library/react';
import {QueryClientProvider} from '@tanstack/react-query';
import {ReactNode} from 'react';
import {createDeviceQueryClient} from './client';
import {cacheActivatedDevice, deviceKeys, productOptions, useManagedDevices, useUpdateManagedProduct} from './devices';
import {getProduct, updateProduct} from '../firestore/repositories/products';
import {getUserProfile} from '../firestore/repositories/users';
import {defaultProduct} from '../firestore/schema/products';

jest.mock('../firestore/repositories/products', () => ({getProduct: jest.fn(), updateProduct: jest.fn()}));
jest.mock('../firestore/repositories/users', () => ({getUserProfile: jest.fn()}));
jest.mock('../firestore/repositories/permissions', () => ({getPermissions: jest.fn()}));
const product = {...defaultProduct, name: 'Ring'};
let client: ReturnType<typeof createDeviceQueryClient>;
const wrapper = ({children}: {children: ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
    jest.resetAllMocks();
    client = createDeviceQueryClient();
    (getProduct as jest.Mock).mockResolvedValue(product);
    (getUserProfile as jest.Mock).mockResolvedValue({products: ['p1']});
    (updateProduct as jest.Mock).mockResolvedValue(undefined);
});
afterEach(() => client.clear());

it('reuses dashboard product reads in the workspace and on return to the dashboard', async () => {
    const first = renderHook(() => useManagedDevices('owner'), {wrapper});
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    first.unmount();
    expect(await client.fetchQuery(productOptions('p1'))).toEqual(product);
    const second = renderHook(() => useManagedDevices('owner'), {wrapper});
    expect(second.result.current.isPending).toBe(false);
    expect(second.result.current.data?.[0].name).toBe('Ring');
    expect(getUserProfile).toHaveBeenCalledTimes(1);
    expect(getProduct).toHaveBeenCalledTimes(1);
});

it('retains cached devices when a background refresh fails and does not retry permission errors', async () => {
    const view = renderHook(() => useManagedDevices('owner'), {wrapper});
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    (getUserProfile as jest.Mock).mockRejectedValue({code: 'permission-denied'});
    await act(async () => {await view.result.current.refetch();});
    expect(view.result.current.data?.[0].name).toBe('Ring');
    await waitFor(() => expect(view.result.current.isError).toBe(true));
    expect(getUserProfile).toHaveBeenCalledTimes(2);
});

it('updates both caches only after a successful save, and never retries a failed write', async () => {
    client.setQueryData(deviceKeys.product('p1'), product);
    client.setQueryData(deviceKeys.list('owner'), [{id: 'p1', ...product}]);
    const view = renderHook(useUpdateManagedProduct, {wrapper});
    (updateProduct as jest.Mock).mockRejectedValueOnce({code: 'permission-denied'});
    await act(async () => {
        await expect(view.result.current.mutateAsync({id: 'p1', changes: {name: 'Failed'}})).rejects.toEqual({code: 'permission-denied'});
    });
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(product);
    expect(updateProduct).toHaveBeenCalledTimes(1);
    await act(async () => {await view.result.current.mutateAsync({id: 'p1', changes: {name: 'Renamed'}});});
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual({...product, name: 'Renamed'});
    expect(client.getQueryData(deviceKeys.list('owner'))).toEqual([{id: 'p1', ...product, name: 'Renamed'}]);
});

it('prevents a late product read from overwriting a completed save', async () => {
    client.setQueryData(deviceKeys.product('p1'), product);
    let resolveRead!: (value: typeof product) => void;
    (getProduct as jest.Mock).mockImplementation(() => new Promise((resolve) => {resolveRead = resolve;}));
    const read = client.fetchQuery({...productOptions('p1'), staleTime: 0}).catch(() => undefined);
    const view = renderHook(useUpdateManagedProduct, {wrapper});
    await act(async () => {await view.result.current.mutateAsync({id: 'p1', changes: {name: 'Saved'}});});
    resolveRead({...product, name: 'Old server result'});
    await read;
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual({...product, name: 'Saved'});
});

it('adds an activated product once and seeds its workspace cache', async () => {
    client.setQueryData(deviceKeys.list('owner'), []);
    const activated = {id: 'p1', ...product, activated: true};
    await cacheActivatedDevice(client, 'owner', activated);
    await cacheActivatedDevice(client, 'owner', activated);
    expect(client.getQueryData(deviceKeys.list('owner'))).toEqual([activated]);
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual({...product, activated: true});
});


it('restarts an unfinished dashboard load after activation instead of leaving it pending', async () => {
    (getUserProfile as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));
    const view = renderHook(() => useManagedDevices('owner'), {wrapper});
    await waitFor(() => expect(getUserProfile).toHaveBeenCalledTimes(1));
    await act(async () => {
        await cacheActivatedDevice(client, 'owner', {id: 'p1', ...product, activated: true});
    });
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    expect(view.result.current.data?.[0].activated).toBe(true);
    expect(getUserProfile).toHaveBeenCalledTimes(2);
});


it('prevents a focus refresh started during a write from replacing the successful save', async () => {
    client.setQueryData(deviceKeys.product('p1'), product);
    let finishWrite!: () => void;
    let finishRead!: (value: typeof product) => void;
    (updateProduct as jest.Mock).mockImplementationOnce(() => new Promise<void>((resolve) => {finishWrite = resolve;}));
    (getProduct as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => {finishRead = resolve;}));
    const view = renderHook(useUpdateManagedProduct, {wrapper});
    let write!: Promise<void>;
    act(() => {write = view.result.current.mutateAsync({id: 'p1', changes: {name: 'Saved'}});});
    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1));
    const read = client.fetchQuery({...productOptions('p1'), staleTime: 0}).catch(() => undefined);
    await act(async () => {finishWrite(); await write;});
    finishRead(product);
    await read;
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual({...product, name: 'Saved'});
});
