import {FormEvent, useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Alert, Box, CircularProgress, TextField} from "@mui/material";
import ArrowForwardRoundedIcon from "@mui/icons-material/ArrowForwardRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import OpenInNewRoundedIcon from "@mui/icons-material/OpenInNewRounded";
import {useLocation, useNavigate} from "react-router";
import type {Product} from "../firestore/schema/products";
import {Link} from "react-router-dom";
import {useManagedProduct, useUpdateManagedProduct} from "../query/devices";
import {buildCustomLinkUpdate, parseCustomLink} from "../custom-link";
import {AppButton, BackButton, FlexPayzLogo, LoadingPanel, PageShell} from "./design-system";
import "../Pages/manager.css";

type SaveState = "idle" | "dirty" | "saving" | "saved" | "failed";
const AUTOSAVE_DELAY = 1200;

export function CustomLinkSettingsWrapper() {
    const {search} = useLocation();
    const productId = new URLSearchParams(search).get('product_id') || '';
    const query = useManagedProduct(productId);
    if (!productId || query.data === null) return <CustomLinkEditorState state="not-found"/>;
    if (!query.data) return <CustomLinkEditorState state={query.isError ? "error" : "loading"} onRetry={() => {void query.refetch();}}/>;
    return <>
        {query.isError && <Alert severity="error">Could not refresh your custom link. Your draft is still here.
            <AppButton onClick={() => {void query.refetch();}}>Retry</AppButton>
        </Alert>}
        <CustomLinkSettings key={productId} productId={productId} productState={query.data}/>
    </>;
}

export function CustomLinkSettings({productId, productState}: {productId: string; productState: Product}) {
    const navigate = useNavigate();
    const {mutateAsync: saveProduct} = useUpdateManagedProduct();
    const [draft, setDraft] = useState(productState.customLink || "");
    const [saveState, setSaveState] = useState<SaveState>("idle");
    const [saveMessage, setSaveMessage] = useState("Autosave on");
    const [copyMessage, setCopyMessage] = useState("");
    const [tested, setTested] = useState(false);
    const autosaveTimer = useRef<number | undefined>();
    const dirty = useRef(false);
    const saving = useRef(false);
    const editRevision = useRef(0);
    const result = useMemo(() => parseCustomLink(draft), [draft]);
    const liveResult = useMemo(() => parseCustomLink(productState.customLink), [productState.customLink]);
    const canSave = result.isValid && Boolean(result.normalizedUrl) && saveState !== "saving";

    useEffect(() => {
        // Refresh clean data, but only a successful write can acknowledge a draft.
        if (!dirty.current) {
            setDraft(productState.customLink || "");
            setTested(false);
            setCopyMessage("");
        }
    }, [productState.customLink]);

    const saveDestination = useCallback(async (mode: "manual" | "autosave") => {
        if (saving.current) return;
        const payload = buildCustomLinkUpdate(draft);
        const revision = editRevision.current;
        saving.current = true;
        setSaveState("saving");
        setSaveMessage(mode === "autosave" ? "Autosaving" : "Saving destination");
        try {
            await saveProduct({id: productId, changes: payload});
            const hasNewEdits = editRevision.current !== revision;
            if (!hasNewEdits) {
                dirty.current = false;
                setDraft(payload.customLink);
            }
            setSaveState(hasNewEdits ? "dirty" : "saved");
            setSaveMessage(hasNewEdits ? "Unsaved destination" : "Destination saved");
        } catch {
            setSaveState("failed");
            setSaveMessage("Save failed. Your draft is still here.");
        } finally {
            saving.current = false;
        }
    }, [draft, productId, saveProduct]);

    useEffect(() => {
        if (!productId || !result.isValid || !result.normalizedUrl || saveState !== "dirty" || saving.current) return;
        autosaveTimer.current = window.setTimeout(() => {void saveDestination("autosave");}, AUTOSAVE_DELAY);
        return () => window.clearTimeout(autosaveTimer.current);
    }, [productId, result.isValid, result.normalizedUrl, saveState, saveDestination]);

    const updateDraft = (value: string) => {
        dirty.current = true;
        editRevision.current += 1;
        setDraft(value);
        setCopyMessage("");
        setTested(false);
        if (!saving.current) {
            setSaveState("dirty");
            setSaveMessage("Unsaved destination");
        }
    };

    const saveChanges = async (event?: FormEvent) => {
        event?.preventDefault();
        if (saving.current) return;
        window.clearTimeout(autosaveTimer.current);
        if (!canSave || !productId) {
            setSaveState("failed");
            setSaveMessage(result.issue === "empty" ? "Enter the website or page this device should open." : "Fix the URL before saving.");
            return;
        }
        await saveDestination("manual");
    };

    const copyDestination = async () => {
        if (!result.normalizedUrl) return;
        try {
            if (!navigator.clipboard?.writeText) {
                throw new Error("Clipboard unavailable");
            }
            await navigator.clipboard.writeText(result.normalizedUrl);
            setCopyMessage("Destination copied");
        } catch {
            setCopyMessage("Copy failed. Select and copy the URL manually.");
        }
    };

    return (
        <PageShell bleed className="custom-link-editor-shell" sx={{py: 0}}>
            <Box className="custom-link-editor-layout">
                <aside className="custom-link-editor-sidebar" aria-label="Custom Link editor navigation">
                    <FlexPayzLogo className="business-editor-logo"/>
                    <div className="custom-link-editor-icon" aria-hidden="true">↗</div>
                    <p className="workspace-sidebar-kicker">{productState.name || "FlexPayz product"}</p>
                    <h2>Custom Link</h2>
                    <nav>
                        <Link to={`/manage-device?product_id=${encodeURIComponent(productId)}`}>Overview</Link>
                        <Link to={`/manage-device?product_id=${encodeURIComponent(productId)}&tab=content`}>Content</Link>
                        <a className="is-active" href="#custom-link-editor">Custom Link <ArrowForwardRoundedIcon fontSize="small"/></a>
                        <Link to={`/manage-device?product_id=${encodeURIComponent(productId)}&tab=settings`}>Settings</Link>
                    </nav>
                    <div className="custom-link-status-card">
                        <strong>{result.isValid ? "Ready to open" : "Needs destination"}</strong>
                        <span>{result.isValid ? "Destination validated" : "No public redirect will be saved."}</span>
                    </div>
                    <div className="business-autosave-card" aria-live="polite">
                        <strong>{saveState === "failed" ? "Needs attention" : "Autosave on"}</strong>
                        <span>{saveMessage}</span>
                    </div>
                </aside>

                <main id="custom-link-editor" className="custom-link-editor-main">
                    <header className="business-editor-header">
                        <div className="business-editor-topbar">
                            <FlexPayzLogo className="business-editor-header-logo"/>
                            <BackButton aria-label="Back to device workspace" onClick={() => navigate(`/manage-device?product_id=${productId}`)}/>
                        </div>
                        <div className="business-editor-title">
                            <p className="business-kicker">CUSTOM LINK SETTINGS</p>
                            <h1><span className="desktop-heading">Send visitors to the right place</span><span className="mobile-heading">Choose the destination</span></h1>
                            <p>Configure one external destination with clear validation before it goes live.</p>
                        </div>
                        <div className={`business-save-pill ${saveState}`} aria-live="polite">
                            {saveState === "saving" ? <CircularProgress size={16} color="inherit"/> : saveState === "saved" ? <CheckRoundedIcon fontSize="small"/> : null}
                            <span>{result.isValid ? "URL ready" : "Not ready"}</span>
                        </div>
                    </header>

                    <form className="custom-link-form" onSubmit={saveChanges}>
                        <section className="custom-link-section">
                            <p className="business-kicker">01 · DESTINATION</p>
                            <h2>Where should this device open?</h2>
                            <div className="custom-link-input-row">
                                <TextField
                                    label="Destination URL"
                                    value={draft}
                                    onChange={(event) => updateDraft(event.target.value)}
                                    error={!result.isValid && result.issue !== "empty"}
                                    helperText={getHelperText(result.issue)}
                                    fullWidth
                                    size="small"
                                    inputMode="url"
                                    autoComplete="url"
                                />
                                {result.isValid && <span className={`custom-link-protocol ${result.isSecure ? "secure" : "warning"}`}>{result.isSecure ? "HTTPS" : "HTTP"}</span>}
                                <a
                                    className={`custom-link-action ${!result.isValid ? "disabled" : ""}`}
                                    href={result.normalizedUrl || undefined}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-disabled={!result.isValid}
                                    onClick={(event) => {
                                        if (!result.isValid) event.preventDefault();
                                        else setTested(true);
                                    }}
                                >
                                    Test link <OpenInNewRoundedIcon fontSize="small"/>
                                </a>
                                <button className="custom-link-action" type="button" onClick={copyDestination} disabled={!result.isValid}>
                                    Copy <ContentCopyRoundedIcon fontSize="small"/>
                                </button>
                            </div>
                            {copyMessage && <p className="custom-link-live" role="status">{copyMessage}</p>}
                        </section>

                        <div className="custom-link-grid">
                            <section className="custom-link-checklist">
                                <p className="business-kicker">PUBLISH CHECKLIST</p>
                                <ChecklistItem complete={result.isSecure} title="Secure protocol" text={result.isSecure ? "HTTPS detected" : result.isValid ? "Legacy HTTP destination" : "HTTPS is added automatically when possible"}/>
                                <ChecklistItem complete={result.isValid} title="Valid domain" text={result.hostname || "Enter a domain such as ateliernorth.co."}/>
                                <ChecklistItem complete title="Redirect behavior" text="Immediate handoff"/>
                                <ChecklistItem complete={tested} title="Test destination" text={tested ? "Opened once from this editor" : "Open once before saving"}/>
                            </section>
                        </div>

                        <section className="custom-link-section custom-link-readiness">
                            <p className="business-kicker">02 · READINESS</p>
                            <h2>{result.isValid ? "URL ready" : "Fix it before saving"}</h2>
                            <p>{result.isValid ? "Destination is valid and ready to publish" : "Enter a domain such as ateliernorth.co."}</p>
                            {liveResult.isValid && !result.isValid && <small>Current live URL remains unchanged: {liveResult.displayHostname}</small>}
                        </section>

                        <div className="business-save-bar" aria-live="polite">
                            <span>{saveMessage}</span>
                            <AppButton type="submit" variant="contained" disabled={!canSave} endIcon={saveState === "saving" ? <CircularProgress size={18} color="inherit"/> : <ArrowForwardRoundedIcon/>}>
                                Save changes
                            </AppButton>
                        </div>
                    </form>
                </main>
            </Box>
        </PageShell>
    );
}

function ChecklistItem({complete, title, text}: {complete: boolean; title: string; text: string}) {
    return (
        <div className={`custom-link-check-item ${complete ? "complete" : ""}`}>
            <span>{complete ? "✓" : "!"}</span>
            <div>
                <strong>{title}</strong>
                <small>{text}</small>
            </div>
        </div>
    );
}

function CustomLinkEditorState({state, onRetry}: {state: "loading" | "not-found" | "error"; onRetry?: () => void}) {
    return (
        <PageShell bleed className="custom-link-editor-shell">
            <div className="business-editor-state" role={state === "loading" ? undefined : "alert"}>
                {state === "loading" ? (
                    <LoadingPanel text="Loading custom link editor"/>
                ) : (
                    <>
                        <FlexPayzLogo/>
                        <h1>{state === "not-found" ? "Device not found" : "Custom Link unavailable"}</h1>
                        <p>Return to My Devices and try again.</p>
                        {state === "error" && <AppButton onClick={onRetry}>Retry</AppButton>}
                    </>
                )}
            </div>
        </PageShell>
    );
}

function getHelperText(issue?: string) {
    if (!issue || issue === "empty") return "Paste a full URL or type a domain; HTTPS is added automatically.";
    if (issue === "unsupported-protocol") return "Only HTTP and HTTPS web links are supported.";
    if (issue === "credentials") return "Remove username or password details from the URL.";
    return "Enter a domain such as ateliernorth.co.";
}
