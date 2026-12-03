import {queryOptions} from '@tanstack/react-query';
import {fetchYouTubeMetadata, ParsedYouTubeUrl} from '../youtube-video';

// Details are checked explicitly before publishing; equivalent links share a cache.
export const youtubeMetadataOptions = (parsed: ParsedYouTubeUrl) => queryOptions({
    queryKey: ['managed-youtube-metadata', parsed.videoId],
    queryFn: () => fetchYouTubeMetadata(parsed),
});
