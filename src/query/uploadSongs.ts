import {QueryClient, queryOptions} from '@tanstack/react-query';
import {getMetadata, ref} from 'firebase/storage';
import {storage} from '../firebase';
import {getUploadSongStoragePath, UploadSongMetadataState, UploadSongSlotDefinition} from '../upload-songs';

export const uploadSongMetadataKey = (productId: string, slotId: string) => ['managed-song-metadata', productId, slotId] as const;

export function uploadSongMetadataOptions(productId: string, slot: UploadSongSlotDefinition) {
    return queryOptions({
        queryKey: uploadSongMetadataKey(productId, slot.id),
        queryFn: async (): Promise<UploadSongMetadataState> => {
            try {
                const metadata = await getMetadata(ref(storage, getUploadSongStoragePath(productId, slot)));
                return {exists: true, metadata};
            } catch (error) {
                if ((error as {code?: string}).code === 'storage/object-not-found') return {exists: false, error: 'missing'};
                // A failed refresh is not proof that a track was deleted.
                throw error;
            }
        },
    });
}

export async function cacheUploadSongMetadata(client: QueryClient, productId: string, slotId: string, metadata: UploadSongMetadataState) {
    const queryKey = uploadSongMetadataKey(productId, slotId);
    await client.cancelQueries({queryKey});
    client.setQueryData(queryKey, metadata);
}
