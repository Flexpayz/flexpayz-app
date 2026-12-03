import {QueryClient, queryOptions, useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {getProduct, updateProduct} from '../firestore/repositories/products';
import {getPermissions} from '../firestore/repositories/permissions';
import {getUserProfile} from '../firestore/repositories/users';
import type {Product, ProductUpdateInput} from '../firestore/schema/products';
import {deviceKeys} from './keys';

export type ManagedDevice = Product & {id: string; type?: string; productType?: string};
export {deviceKeys} from './keys';

export const productOptions = (id: string) => queryOptions({
    queryKey: deviceKeys.product(id),
    queryFn: () => getProduct(id),
});

export function useManagedDevices(uid: string) {
    const client = useQueryClient();
    return useQuery({
        queryKey: deviceKeys.list(uid),
        enabled: Boolean(uid),
        queryFn: async ({signal}) => {
            const user = await getUserProfile(uid);
            signal.throwIfAborted();
            const products = await Promise.all((user?.products || []).map(async (id) => {
                // A list refresh must also refresh stale product entries, while
                // fresh entries and concurrent workspace requests are reused.
                const product = await client.fetchQuery(productOptions(id));
                return product ? {id, ...product} : null;
            }));
            signal.throwIfAborted();
            return products.filter((product): product is ManagedDevice => product !== null);
        },
    });
}

export function useManagedProduct(id: string) {
    return useQuery({...productOptions(id), enabled: Boolean(id)});
}

export function useManagedPermissions(id: string) {
    return useQuery({
        queryKey: deviceKeys.permissions(id),
        queryFn: () => getPermissions(id),
        enabled: Boolean(id),
    });
}

export async function cancelDeviceReads(client: QueryClient, id: string) {
    await Promise.all([
        client.cancelQueries({queryKey: deviceKeys.product(id)}),
        client.cancelQueries({queryKey: deviceKeys.lists}),
    ]);
}

export function patchDeviceCache(client: QueryClient, id: string, changes: Partial<Product>) {
    client.setQueryData<Product | null>(deviceKeys.product(id), (current) => current ? {...current, ...changes} : current);
    client.setQueriesData<ManagedDevice[]>({queryKey: deviceKeys.lists}, (devices) =>
        devices?.map((device) => device.id === id ? {...device, ...changes} : device));
}

export function useUpdateManagedProduct() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: ({id, changes}: {id: string; changes: ProductUpdateInput}) => updateProduct(id, changes),
        onMutate: ({id}) => cancelDeviceReads(client, id),
        onSuccess: async (_result, {id, changes}) => {
            // Focus/reconnection can start another read while the write is in flight.
            // Cancel that read too, before publishing the confirmed save.
            await cancelDeviceReads(client, id);
            patchDeviceCache(client, id, changes as Partial<Product>);
        },
    });
}

export async function cacheActivatedDevice(client: QueryClient, uid: string, device: ManagedDevice) {
    await cancelDeviceReads(client, device.id);
    const {id, ...product} = device;
    client.setQueryData(deviceKeys.product(id), product);
    client.setQueryData<ManagedDevice[]>(deviceKeys.list(uid), (devices) =>
        devices ? [...devices.filter((item) => item.id !== id), device] : undefined);
    // If activation interrupted the initial list read, restart it now; otherwise
    // keep the confirmed device visible and revalidate membership on next visit.
    await client.invalidateQueries({
        queryKey: deviceKeys.list(uid),
        refetchType: client.getQueryData(deviceKeys.list(uid)) ? 'none' : 'active',
    });
}
