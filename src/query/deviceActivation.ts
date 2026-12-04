import {useMutation, useQueryClient} from '@tanstack/react-query';
import {findProductsByUnlockCode, getProductDocument, updateProduct} from '../firestore/repositories/products';
import {addProductToUser} from '../firestore/repositories/users';
import {cacheActivatedDevice, ManagedDevice} from './devices';

export class DeviceActivationError extends Error {
    constructor(public code: 'not-found' | 'already-activated') {super(code);}
}

// Both operations are explicit user actions. Never replay activation on reconnect.
export function useVerifyDeviceCode() {
    return useMutation({
        retry: false, networkMode: 'always', gcTime: 0,
        mutationFn: async (code: string): Promise<ManagedDevice> => {
            const product = (await findProductsByUnlockCode(code))[0];
            if (!product) throw new DeviceActivationError('not-found');
            if (product.data.activated) throw new DeviceActivationError('already-activated');
            return {id: product.id, ...product.data};
        },
    });
}

export function useActivateDevice(userId: string) {
    const client = useQueryClient();
    return useMutation({
        retry: false, networkMode: 'always', gcTime: 0,
        mutationFn: async (device: ManagedDevice): Promise<ManagedDevice> => {
            if (!userId) throw new Error('An authenticated user is required');
            // Revalidate immediately before writes; never trust a cached lookup.
            const latest = await getProductDocument(device.id);
            if (!latest) throw new DeviceActivationError('not-found');
            if (latest.data.activated) throw new DeviceActivationError('already-activated');
            await updateProduct(device.id, {activated: true});
            await addProductToUser(userId, device.id);
            return {...device, ...latest.data, activated: true};
        },
        onSuccess: device => cacheActivatedDevice(client, userId, device),
    });
}
