import {QueryClient, queryOptions} from '@tanstack/react-query';
import {getDownloadURL, ref} from 'firebase/storage';
import {storage} from '../firebase';

export type BusinessCardImage = 'profile' | 'logo';
export const businessCardImageKey = (id: string, image: BusinessCardImage) => ['managed-business-card-image', id, image] as const;
export const businessCardImageOptions = (id: string, image: BusinessCardImage) => queryOptions({
    queryKey: businessCardImageKey(id, image),
    enabled: Boolean(id),
    queryFn: async () => {
        const path = image === 'profile' ? `images/${id}` : `images/logo-${id}`;
        try {return await getDownloadURL(ref(storage, path));}
        catch (error) {
            if ((error as {code?: string}).code === 'storage/object-not-found') return '';
            throw error;
        }
    },
});

// Upload/removal has already succeeded. Cancel older reads before publishing its URL.
export function cacheBusinessCardImage(client: QueryClient, id: string, image: BusinessCardImage, url: string) {
    const queryKey = businessCardImageKey(id, image);
    void client.cancelQueries({queryKey, exact: true});
    client.setQueryData(queryKey, url);
}
