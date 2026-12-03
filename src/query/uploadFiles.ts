import {QueryClient, queryOptions} from '@tanstack/react-query';
import {getMetadata, ref} from 'firebase/storage';
import {storage} from '../firebase';
import {getUploadFileStoragePath, UploadFileMetadataState, UploadFileSlotDefinition} from '../upload-files';

export const uploadFileMetadataKey = (productId: string, slotId: string) => ['managed-file-metadata', productId, slotId] as const;

export function uploadFileMetadataOptions(productId: string, slot: UploadFileSlotDefinition) {
    return queryOptions({
        queryKey: uploadFileMetadataKey(productId, slot.id),
        queryFn: async (): Promise<UploadFileMetadataState> => {
            try {
                const metadata = await getMetadata(ref(storage, getUploadFileStoragePath(productId, slot)));
                return {exists: true, metadata};
            } catch (error) {
                if ((error as {code?: string}).code === 'storage/object-not-found') return {exists: false, error: 'missing'};
                // A failed refresh is not proof that a document was deleted.
                throw error;
            }
        },
    });
}

export async function cacheUploadFileMetadata(client: QueryClient, productId: string, slotId: string, metadata: UploadFileMetadataState) {
    const queryKey = uploadFileMetadataKey(productId, slotId);
    await client.cancelQueries({queryKey});
    client.setQueryData(queryKey, metadata);
}
