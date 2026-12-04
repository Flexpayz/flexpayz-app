import {act, renderHook, waitFor} from '@testing-library/react';
import {focusManager, onlineManager, QueryClientProvider} from '@tanstack/react-query';
import {ReactNode} from 'react';
import {createDeviceQueryClient} from './client';
import {deviceKeys} from './devices';
import {useActivateDevice, useVerifyDeviceCode} from './deviceActivation';
import {findProductsByUnlockCode, getProductDocument, updateProduct} from '../firestore/repositories/products';
import {addProductToUser} from '../firestore/repositories/users';
import {defaultProduct} from '../firestore/schema/products';

jest.mock('../firestore/repositories/products', () => ({findProductsByUnlockCode: jest.fn(), getProductDocument: jest.fn(), updateProduct: jest.fn()}));
jest.mock('../firestore/repositories/users', () => ({addProductToUser: jest.fn()}));
jest.mock('../firestore/repositories/permissions', () => ({getPermissions: jest.fn()}));
const product = {...defaultProduct, name: 'New ring', activated: false};
const device = {id: 'p1', ...product};
let client: ReturnType<typeof createDeviceQueryClient>;
const wrapper = ({children}: {children: ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
beforeEach(() => {
    jest.resetAllMocks(); client = createDeviceQueryClient();
    client.setQueryData(deviceKeys.list('owner'), []);
    (findProductsByUnlockCode as jest.Mock).mockResolvedValue([{id: 'p1', data: product}]);
    (getProductDocument as jest.Mock).mockResolvedValue({id: 'p1', data: product});
    (updateProduct as jest.Mock).mockResolvedValue(undefined); (addProductToUser as jest.Mock).mockResolvedValue(undefined);
});
afterEach(() => {client.clear(); focusManager.setFocused(undefined); onlineManager.setOnline(true);});
it('verifies without writing or storing activation codes in the query cache', async () => {
    const hook = renderHook(() => useVerifyDeviceCode(), {wrapper});
    await act(async () => {expect(await hook.result.current.mutateAsync('ABC123')).toEqual(device);});
    expect(findProductsByUnlockCode).toHaveBeenCalledWith('ABC123'); expect(updateProduct).not.toHaveBeenCalled();
    expect(client.getQueryCache().getAll().map(q => q.queryKey)).toEqual([deviceKeys.list('owner')]);
});
it('revalidates and publishes confirmed data only after both writes succeed', async () => {
    let complete!: () => void;
    (getProductDocument as jest.Mock).mockResolvedValue({id: 'p1', data: {...product, name: 'Latest name'}});
    (addProductToUser as jest.Mock).mockImplementation(() => new Promise<void>(resolve => {complete = resolve;}));
    const hook = renderHook(() => useActivateDevice('owner'), {wrapper});
    let pending!: Promise<unknown>;
    act(() => {pending = hook.result.current.mutateAsync(device);});
    await waitFor(() => expect(addProductToUser).toHaveBeenCalledWith('owner', 'p1'));
    expect(updateProduct).toHaveBeenCalledWith('p1', {activated: true});
    expect(client.getQueryData(deviceKeys.product('p1'))).toBeUndefined();
    await act(async () => {complete(); await pending;});
    const activated = {...product, name: 'Latest name', activated: true};
    expect(client.getQueryData(deviceKeys.product('p1'))).toEqual(activated);
    expect(client.getQueryData(deviceKeys.list('owner'))).toEqual([{id: 'p1', ...activated}]);
});
it.each([{data: null, code: 'not-found'}, {data: {id: 'p1', data: {...product, activated: true}}, code: 'already-activated'}])('blocks writes when revalidation returns $code', async ({data, code}) => {
    (getProductDocument as jest.Mock).mockResolvedValue(data);
    const hook = renderHook(() => useActivateDevice('owner'), {wrapper});
    await act(async () => {await expect(hook.result.current.mutateAsync(device)).rejects.toMatchObject({code});});
    expect(updateProduct).not.toHaveBeenCalled(); expect(addProductToUser).not.toHaveBeenCalled();
});
it.each(['product', 'membership'])('does not retry or publish success when the %s write fails', async stage => {
    const failed = stage === 'product' ? updateProduct : addProductToUser;
    (failed as jest.Mock).mockRejectedValue({code: 'unavailable'});
    const hook = renderHook(() => useActivateDevice('owner'), {wrapper});
    await act(async () => {await expect(hook.result.current.mutateAsync(device)).rejects.toMatchObject({code: 'unavailable'});});
    await act(async () => {focusManager.setFocused(false); focusManager.setFocused(true); onlineManager.setOnline(false); onlineManager.setOnline(true);});
    expect(failed).toHaveBeenCalledTimes(1); expect(client.getQueryData(deviceKeys.list('owner'))).toEqual([]);
    expect(client.getQueryData(deviceKeys.product('p1'))).toBeUndefined();
    if (stage === 'product') expect(addProductToUser).not.toHaveBeenCalled();
});
it('allows an explicit retry after a failed product write and rereads the product', async () => {
    (updateProduct as jest.Mock).mockRejectedValueOnce({code: 'unavailable'});
    const hook = renderHook(() => useActivateDevice('owner'), {wrapper});
    await act(async () => {await expect(hook.result.current.mutateAsync(device)).rejects.toMatchObject({code: 'unavailable'});});
    await act(async () => {await hook.result.current.mutateAsync(device);});
    expect(getProductDocument).toHaveBeenCalledTimes(2); expect(updateProduct).toHaveBeenCalledTimes(2);
    expect(addProductToUser).toHaveBeenCalledTimes(1);
});
