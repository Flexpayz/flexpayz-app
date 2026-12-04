import {useMemo, useState} from "react";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import DescriptionRoundedIcon from "@mui/icons-material/DescriptionRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import IosShareRoundedIcon from "@mui/icons-material/IosShareRounded";
import CircularProgress from "@mui/material/CircularProgress";
import {useQueries} from "@tanstack/react-query";
import {Alert} from "@mui/material";
import {useNavigate} from "react-router";
import {publicDocumentOptions} from "../query/publicMedia";
import {Product} from "../control-state";
import {downloadPublicDocument, sharePublicDocument} from "../public-documents";
import {
    UPLOAD_FILE_SLOTS,
    UploadFileMetadataState,
    UploadFilePublicDocument,
    UploadFileSlotId,
    getReadyUploadFileDocuments,
} from "../upload-files";
import {AppButton, LoadingPanel} from "./design-system";
import {PublicPageHeader} from "./public-page-header";
import {TranslatePublicCopy, usePublicLanguage, withPublicLanguageParam} from "../public-i18n";

type MetadataBySlot = Record<UploadFileSlotId, UploadFileMetadataState>;
type DocumentActionStatus = Record<string, string>;

export function UploadFilesPublicPage({product, productId, fromDashboard = false}: {product: Product; productId: string; fromDashboard?: boolean}) {
    const queries = useQueries({queries: UPLOAD_FILE_SLOTS.map((slot) => publicDocumentOptions(productId, slot))});
    const metadataBySlot = Object.fromEntries(UPLOAD_FILE_SLOTS.map((slot, index) => [slot.id, queries[index].data || {exists: false}])) as MetadataBySlot;
    const loading = queries.some((query) => query.isPending);
    const hasError = queries.some((query) => query.isError);
    const navigate = useNavigate();
    const [actionStatus, setActionStatus] = useState<DocumentActionStatus>({});
    const [pageShareStatus, setPageShareStatus] = useState("");
    const {language, t} = usePublicLanguage();

    const documents = useMemo(() => getReadyUploadFileDocuments(product, productId, metadataBySlot), [metadataBySlot, product, productId]);

    const runDocumentAction = async (document: UploadFilePublicDocument, action: "download" | "share") => {
        const key = `${document.slot.id}-${action}`;
        setActionStatus((prev) => ({...prev, [key]: action === "download" ? t("files.downloading") : t("files.preparingShare")}));
        const result = action === "download" ? await downloadPublicDocument(document) : await sharePublicDocument(document);
        if (result.status === "cancelled") {
            setActionStatus((prev) => ({...prev, [key]: t("files.shareCancelled")}));
            return;
        }
        setActionStatus((prev) => ({
            ...prev,
            [key]: result.status === "success"
                ? action === "download" ? t("files.downloadReady") : t("files.shared")
                : result.message,
        }));
    };

    return (
        <div className="upload-files-public-page">
            <div className="upload-files-public-circles" aria-hidden="true"><span/><span/></div>
            <PublicPageHeader productId={productId} fromDashboard={fromDashboard} onBackToDashboard={() => navigate(withPublicLanguageParam(`/show-product?product_id=${encodeURIComponent(productId)}`, language))} shareTitle={t("files.shareTitle", {name: product.name || "FlexPayz"})} onShareMessage={setPageShareStatus}/>

            <main className="upload-files-public-main">
                <section className="upload-files-public-hero">
                    <p className="business-kicker">{product.name || t("files.kickerFallback")}</p>
                    <h1>{t("files.title")}</h1>
                    <p>{t("files.description")}</p>
                    <span>{documents.length === 1 ? t("files.count.one") : t("files.count.other", {count: documents.length})}</span>
                </section>

                <section className="upload-files-public-panel" aria-label={t("files.panelLabel")}>
                    {loading && !documents.length && <UploadFilesPublicSkeleton t={t}/>}
                    {hasError && <Alert severity="error">{t("public.media.refreshFailed")} <AppButton onClick={() => queries.forEach((query) => {void query.refetch();})}>{t("public.retry")}</AppButton></Alert>}
                    {!loading && !hasError && documents.length === 0 && <UploadFilesPublicEmpty title={t("files.empty.title")} text={t("files.empty.message")}/>}
                    {documents.length > 0 && (
                        <ul className="upload-files-public-list">
                            {documents.map((document) => (
                                <li key={document.slot.id}>
                                    <DocumentRow
                                        document={document}
                                        downloadStatus={actionStatus[`${document.slot.id}-download`]}
                                        shareStatus={actionStatus[`${document.slot.id}-share`]}
                                        onDownload={() => runDocumentAction(document, "download")}
                                        onShare={() => runDocumentAction(document, "share")}
                                        t={t}
                                    />
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
            </main>

            <footer className="upload-files-public-footer" aria-live="polite">
                <span>{pageShareStatus || t("public.footer.secure")}</span>
            </footer>
        </div>
    );
}

function DocumentRow({
    document,
    downloadStatus,
    shareStatus,
    onDownload,
    onShare,
    t,
}: {
    document: UploadFilePublicDocument;
    downloadStatus?: string;
    shareStatus?: string;
    onDownload(): void;
    onShare(): void;
    t: TranslatePublicCopy;
}) {
    const downloading = downloadStatus === t("files.downloading");
    const sharing = shareStatus === t("files.preparingShare");

    return (
        <article className="upload-files-public-document">
            <span className="upload-files-public-pdf" aria-hidden="true"><DescriptionRoundedIcon/></span>
            <div>
                <p>{t("files.document", {number: document.slot.number})}</p>
                <h2>{document.displayName}</h2>
                <small>{document.originalName} · PDF · {document.sizeLabel}</small>
                {(downloadStatus || shareStatus) && <em aria-live="polite">{downloadStatus || shareStatus}</em>}
            </div>
            <div>
                <button type="button" onClick={onDownload} disabled={downloading} aria-label={`Download ${document.displayName}`}>
                    {downloading ? <CircularProgress size={16} color="inherit"/> : <DownloadRoundedIcon fontSize="small"/>}
                    {t("files.download")}
                </button>
                <button type="button" onClick={onShare} disabled={sharing} aria-label={`Share ${document.displayName}`}>
                    {sharing ? <CircularProgress size={16} color="inherit"/> : <IosShareRoundedIcon fontSize="small"/>}
                    {t("files.share")}
                </button>
            </div>
        </article>
    );
}

function UploadFilesPublicSkeleton({t}: {t: TranslatePublicCopy}) {
    return (
        <div className="upload-files-public-skeleton">
            <LoadingPanel text={t("files.loading")}/>
        </div>
    );
}

function UploadFilesPublicEmpty({title, text}: {title: string; text: string}) {
    return (
        <div className="upload-files-public-empty">
            <span aria-hidden="true"><ContentCopyRoundedIcon/></span>
            <h2>{title}</h2>
            <p>{text}</p>
        </div>
    );
}
