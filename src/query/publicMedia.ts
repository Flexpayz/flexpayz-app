import {queryOptions} from '@tanstack/react-query';
import {getDownloadURL, getMetadata, ref} from 'firebase/storage';
import {storage} from '../firebase';
import {getUploadFileStoragePath, UploadFileMetadataState, UploadFileSlotDefinition} from '../upload-files';
import {getUploadSongStoragePath, UploadSongMetadataState, UploadSongSlotDefinition} from '../upload-songs';
import {fetchYouTubeMetadata, ParsedYouTubeUrl} from '../youtube-video';

export const publicDocumentOptions = (id: string, slot: UploadFileSlotDefinition) => queryOptions({
    queryKey: ['public-document', id, slot.id],
    enabled: Boolean(id),
    queryFn: async (): Promise<UploadFileMetadataState> => {
        try {return {exists: true, metadata: await getMetadata(ref(storage, getUploadFileStoragePath(id, slot)))};}
        catch (error) {
            if ((error as {code?: string}).code === 'storage/object-not-found') return {exists: false, error: 'missing'};
            throw error;
        }
    },
});
export const publicSongOptions = (id: string, slot: UploadSongSlotDefinition) => queryOptions({
    queryKey: ['public-song', id, slot.id],
    enabled: Boolean(id),
    queryFn: async (): Promise<{metadata: UploadSongMetadataState; url: string}> => {
        try {
            const reference = ref(storage, getUploadSongStoragePath(id, slot));
            const [metadata, url] = await Promise.all([getMetadata(reference), getDownloadURL(reference)]);
            return {metadata: {exists: true, metadata}, url};
        } catch (error) {
            if ((error as {code?: string}).code === 'storage/object-not-found') return {metadata: {exists: false, error: 'missing'}, url: ''};
            throw error;
        }
    },
});
export const publicVideoOptions = (id: string, parsed: ParsedYouTubeUrl | null) => queryOptions({
    queryKey: ['public-video', id, parsed?.videoId],
    enabled: Boolean(id && parsed),
    queryFn: async () => {
        if (!parsed) throw new Error('Invalid video');
        const metadata = await fetchYouTubeMetadata(parsed);
        if (metadata.source === 'fallback') throw new Error('Video details unavailable');
        return metadata;
    },
});
