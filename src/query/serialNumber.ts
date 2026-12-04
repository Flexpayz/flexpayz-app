import {queryOptions} from '@tanstack/react-query';
import {getSerialNumber} from '../firestore/repositories/serialNumbers';
import type {SerialNumberRecord} from '../firestore/schema/serialNumbers';

export const serialNumberOptions = (serial: string) => queryOptions({
    queryKey: ['public-serial-number', serial],
    queryFn: () => getSerialNumber(serial),
    enabled: Boolean(serial),
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
});

export function getSerialDestination(data: SerialNumberRecord) {
    if (!data.productID) return null;
    const id = encodeURIComponent(data.productID);
    if (data.type === 'sanitas-payment-ring') return {
        external: true,
        url: data.redirectUrl?.replace('{productID}', id) || `https://app.sanitas.org.ro/show/dashboard?product_id=${id}`,
    };
    return {external: false, url: `/show-product?product_id=${id}`};
}
