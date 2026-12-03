import {useManagedProduct, useUpdateManagedProduct} from "../query/devices";
import {useBusinessCardDraft} from "../query/useBusinessCardDraft";
import {Link} from "react-router-dom";
import {createContext, ChangeEvent, FormEvent, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState} from "react";
import {Alert, Box, CircularProgress, TextField} from "@mui/material";
import ArrowForwardRoundedIcon from "@mui/icons-material/ArrowForwardRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import DescriptionRoundedIcon from "@mui/icons-material/DescriptionRounded";
import {getDownloadURL, ref, uploadBytes} from "firebase/storage";
import {useLocation, useNavigate} from "react-router";
import {storage} from "../App";
import {
    calculateBusinessCardCompletion,
    isValidEmail,
    isValidUrlDraft,
    serializeBusinessCardUpdate
} from "../business-card";
import {Product} from "../control-state";
import {ManageProductContext} from "../contexts";
import {PageShell, FlexPayzLogo, AppButton, BackButton, LoadingPanel} from "./design-system";
import {Asset, DB_STORAGE} from "./baby-journal-settings";
import {ImageAssetUpload} from "./image-asset-upload";
import {getProductIdFromURL} from "../utils";
import {useSaveBusinessCardData} from "../useProductData";
import FacebookIcon from "../assets/social/facebook.svg?react";
import InstagramIcon from "../assets/social/instagram.svg?react";
import TikTokIcon from "../assets/social/tiktok.svg?react";
import YouTubeIcon from "../assets/social/youtube.svg?react";
import "../Pages/manager.css";

import {createBusinessCardSaveTrace} from "../business-card-save-diagnostics";

type SaveState = "idle" | "dirty" | "saving" | "saved" | "failed";
type UploadState = "idle" | "uploading" | "ready" | "failed";

const BusinessCardDraftSaveContext = createContext<(saved: Partial<Product>) => void>(() => undefined);

const TEXT_AUTOSAVE_DELAY = 1200;
const ABOUT_LIMIT = 260;

const TEXT_FIELDS: (keyof Product)[] = [
    "firstName",
    "lastName",
    "title",
    "email",
    "email2",
    "email3",
    "phoneNumber",
    "phoneNumber2",
    "phoneNumber3",
    "website",
    "website2",
    "about",
    "address",
    "address2",
    "zipCode",
    "city",
    "country",
    "linkedIn",
    "instagram",
    "facebook",
    "youtube",
    "tiktok",
    "companyName",
    "companyRegNumber",
    "companyAddress",
    "companyCity",
    "companyCountry",
    "companyPhoneNumber",
    "companyAbout",
    "businessFile",
    "logo",
];

export function BusinessSettingsWrapper() {
    const {search} = useLocation();
    const productId = new URLSearchParams(search).get('product_id') || '';
    const query = useManagedProduct(productId);
    if (!productId || query.data === null) return <BusinessCardEditorState state="not-found"/>;
    if (!query.data) return <BusinessCardEditorState state={query.isError ? "error" : "loading"} onRetry={() => {void query.refetch();}}/>;
    return <BusinessCardDraftProvider key={productId} product={query.data}>
        {query.isError && <Alert severity="error">Could not refresh your business card. Your draft is still here.
            <AppButton onClick={() => {void query.refetch();}}>Retry</AppButton>
        </Alert>}
        <BusinessSettings/>
    </BusinessCardDraftProvider>;
}

function BusinessCardDraftProvider({product, children}: {product: Product; children: ReactNode}) {
    const [productState, setProductState, acknowledgeSaved] = useBusinessCardDraft(product);
    return <ManageProductContext.Provider value={{productState, setProductState, invalidFields: new Map()}}>
        <BusinessCardDraftSaveContext.Provider value={acknowledgeSaved}>{children}</BusinessCardDraftSaveContext.Provider>
    </ManageProductContext.Provider>;
}

export function BusinessSettings() {
    const navigate = useNavigate();
    const productId = getProductIdFromURL();
    const {productState, setProductState} = useContext(ManageProductContext);
    const acknowledgeSaved = useContext(BusinessCardDraftSaveContext);
    const saveBusinessCardData = useSaveBusinessCardData();
    const {mutateAsync: saveProduct} = useUpdateManagedProduct();
    const [profileImageURL, setProfileImageURL] = useState("");
    const [logoImageURL, setLogoImageURL] = useState(productState.logo || "");
    const [saveState, setSaveState] = useState<SaveState>("idle");
    const [saveMessage, setSaveMessage] = useState("Autosave on");
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [logoUploadState, setLogoUploadState] = useState<UploadState>(productState.logo ? "ready" : "idle");
    const [cvUploadState, setCvUploadState] = useState<UploadState>(productState.cv ? "ready" : "idle");
    const [showOptional, setShowOptional] = useState({
        email2: Boolean(productState.email2),
        email3: Boolean(productState.email3),
        phoneNumber2: Boolean(productState.phoneNumber2),
        phoneNumber3: Boolean(productState.phoneNumber3),
        website2: Boolean(productState.website2),
    });
    const autosaveTimer = useRef<number | undefined>();
    const saving = useRef(false);
    const editRevision = useRef(0);
    const profileImageRevision = useRef(0);
    const logoImageRevision = useRef(0);

    useEffect(() => {
        if (!productId) return;
        let active = true;
        const initialProfileRevision = profileImageRevision.current;
        const initialLogoRevision = logoImageRevision.current;
        const imageRef = ref(storage, `images/${productId}`);
        getDownloadURL(imageRef).then((url) => {
            if (active && profileImageRevision.current === initialProfileRevision) setProfileImageURL(url);
        }).catch(() => undefined);
        const logoRef = ref(storage, `images/logo-${productId}`);
        getDownloadURL(logoRef).then((url) => {
            if (!active || logoImageRevision.current !== initialLogoRevision) return;
            setLogoImageURL(url);
            setProductState((prev: Product) => ({...prev, logo: url}));
            setLogoUploadState("ready");
        }).catch(() => undefined);
        return () => {active = false;};
    }, [productId, setProductState]);

    const completion = useMemo(
        () => calculateBusinessCardCompletion(productState, Boolean(profileImageURL)),
        [productState, profileImageURL]
    );

    const updateField = useCallback((field: keyof Product, value: string | boolean) => {
        setProductState((prev: Product) => ({...prev, [field]: value}));
        if (TEXT_FIELDS.includes(field)) {
            editRevision.current += 1;
            if (saving.current) return;
            setSaveState("dirty");
            setSaveMessage("Unsaved changes");
        }
    }, [setProductState]);

    const validation = useMemo(() => validateBusinessCard(productState), [productState]);

    const profileImageAssets = useMemo<Asset[]>(
        () => profileImageURL ? [{name: "Profile image", url: profileImageURL}] : [],
        [profileImageURL]
    );

    const logoImageAssets = useMemo<Asset[]>(
        () => logoImageURL ? [{name: "Company logo", url: logoImageURL}] : [],
        [logoImageURL]
    );

    const updateProfileImage = useCallback((assets: Asset[]) => {
        profileImageRevision.current += 1;
        const nextImage = assets[0]?.url || "";
        setProfileImageURL(nextImage);
    }, []);

    const updateCompanyLogo = useCallback((assets: Asset[]) => {
        logoImageRevision.current += 1;
        const nextLogo = assets[0]?.url || "";
        setLogoImageURL(nextLogo);
        setLogoUploadState(nextLogo ? "ready" : "idle");
        updateField("logo", nextLogo);
    }, [updateField]);

    useEffect(() => {
        if (saveState !== "dirty" || saving.current || cvUploadState === "uploading" || Object.keys(validation).length > 0 || !productId) return;

        window.clearTimeout(autosaveTimer.current);
        autosaveTimer.current = window.setTimeout(async () => {
            const revision = editRevision.current;
            saving.current = true;
            setSaveState("saving");
            setSaveMessage("Autosaving");
            try {
                const update = serializeBusinessCardUpdate(productState);
                await createBusinessCardSaveTrace("autosave", productId, update).run(
                    "firestore-update", () => saveProduct({id: productId, changes: update})
                );
                acknowledgeSaved(update);
                const hasNewEdits = editRevision.current !== revision;
                setSaveState(hasNewEdits ? "dirty" : "saved");
                setSaveMessage(hasNewEdits ? "Unsaved changes" : "Autosaved just now");
            } catch {
                setSaveState("failed");
                setSaveMessage("Autosave failed. Your draft is still here.");
            } finally {
                saving.current = false;
            }
        }, TEXT_AUTOSAVE_DELAY);

        return () => window.clearTimeout(autosaveTimer.current);
    }, [productId, productState, saveState, validation, saveProduct, cvUploadState, acknowledgeSaved]);

    const saveChanges = async (event?: FormEvent) => {
        event?.preventDefault();
        if (saving.current || cvUploadState === "uploading") return;
        const nextErrors = validateBusinessCard(productState);
        setErrors(nextErrors);
        if (Object.keys(nextErrors).length > 0) {
            setSaveState("failed");
            setSaveMessage("Fix the highlighted fields before saving.");
            return;
        }

        window.clearTimeout(autosaveTimer.current);
        saving.current = true;
        const revision = editRevision.current;
        setSaveState("saving");
        setSaveMessage("Saving changes");
        try {
            await saveBusinessCardData();
            acknowledgeSaved(serializeBusinessCardUpdate(productState));
            const hasNewEdits = editRevision.current !== revision;
            setSaveState(hasNewEdits ? "dirty" : "saved");
            setSaveMessage(hasNewEdits ? "Unsaved changes" : "Changes saved");
        } catch {
            setSaveState("failed");
            setSaveMessage("Save failed. Your draft is still here.");
        } finally {
            saving.current = false;
        }
    };

    const uploadCV = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file || !productId || saving.current || cvUploadState === "uploading") return;
        if (file.type !== "application/pdf") {
            setCvUploadState("failed");
            return;
        }

        setCvUploadState("uploading");
        try {
            const cvRef = ref(storage, `documents/${productId}/CV`);
            await uploadBytes(cvRef, file);
            await saveProduct({id: productId, changes: {cv: true, businessFile: file.name}});
            updateField("cv", true);
            updateField("businessFile", file.name);
            setCvUploadState("ready");
        } catch {
            setCvUploadState("failed");
        }
    };

    return (
        <PageShell bleed className="business-editor-shell" sx={{py: 0}}>
            <Box className="business-editor-layout">
                <aside className="business-editor-sidebar" aria-label="Business Card editor navigation">
                    <FlexPayzLogo className="business-editor-logo"/>
                    <div className="business-editor-side-avatar" aria-hidden="true">BC</div>
                    <p className="workspace-sidebar-kicker">{productState.name || "FlexPayz product"}</p>
                    <h2>Business Card</h2>
                    <nav>
                        <Link to={`/manage-device?product_id=${productId}`}>Overview</Link>
                        <Link to={`/manage-device?product_id=${productId}&tab=content`}>Content</Link>
                        <a className="is-active" href="#business-card-editor">Business Card <ArrowForwardRoundedIcon fontSize="small"/></a>
                        <Link to={`/manage-device?product_id=${productId}&tab=settings`}>Settings</Link>
                    </nav>
                    <div className="business-editor-completion">
                        <span>Completion</span>
                        <strong>{completion}%</strong>
                        <div className="business-completion-meter" aria-hidden="true"><i style={{transform: `scaleX(${completion / 100})`}}/></div>
                        <small>{completion >= 80 ? "Profile and contact are ready." : "Complete the essentials first."}</small>
                    </div>
                    <div className="business-autosave-card" aria-live="polite">
                        <strong>{saveState === "failed" ? "Needs attention" : "Autosave on"}</strong>
                        <span>{saveMessage}</span>
                    </div>
                </aside>

                <main id="business-card-editor" className="business-editor-main">
                    <header className="business-editor-header">
                        <div className="business-editor-topbar">
                            <FlexPayzLogo className="business-editor-header-logo"/>
                            <BackButton aria-label="Back to device workspace" onClick={() => navigate(`/manage-device?product_id=${productId}`)}/>
                        </div>
                        <div className="business-editor-title">
                            <p className="business-kicker">BUSINESS CARD EDITOR</p>
                            <h1><span className="desktop-heading">Build your Business Card</span><span className="mobile-heading">Build your profile</span></h1>
                            <p>Complete the essentials first. You can refine details later.</p>
                        </div>
                        <div className={`business-save-pill ${saveState}`} aria-live="polite">
                            {saveState === "saving" ? <CircularProgress size={16} color="inherit"/> : saveState === "saved" ? <CheckRoundedIcon fontSize="small"/> : null}
                            <span>{saveState === "dirty" ? "Unsaved" : saveState === "failed" ? "Failed" : saveState === "saving" ? "Saving" : "Autosaved"}</span>
                        </div>
                    </header>

                    <form className="business-editor-form" onSubmit={saveChanges}>
                        <BusinessCardCompletion completion={completion}/>
                        <EditorSection number="01" eyebrow="PROFILE" title="Your introduction">
                            <div className="business-profile-grid">
                                <div className="business-photo-card">
                                    <strong>Profile photo</strong>
                                    <ImageAssetUpload
                                        value={profileImageAssets}
                                        onChange={updateProfileImage}
                                        storageFolder={DB_STORAGE.BABY_JOURNAL}
                                        storagePath={productId ? `images/${productId}` : undefined}
                                        shape="circle"
                                        label="Profile photo"
                                        className="business-profile-uploader"
                                    />
                                </div>
                                <div className="business-field-grid">
                                    <EditorTextField label="First name" value={productState.firstName} onChange={(value) => updateField("firstName", value)} autoComplete="given-name"/>
                                    <EditorTextField label="Last name" value={productState.lastName} onChange={(value) => updateField("lastName", value)} autoComplete="family-name"/>
                                    <EditorTextField label="Professional title" value={productState.title} onChange={(value) => updateField("title", value)} autoComplete="organization-title"/>
                                    <EditorTextField className="wide" label="About" value={productState.about} onChange={(value) => updateField("about", value)} multiline minRows={3} error={errors.about} helperText={`${productState.about.length} / ${ABOUT_LIMIT}`}/>
                                </div>
                            </div>
                        </EditorSection>

                        <EditorSection number="02" eyebrow="CONTACT" title="How people reach you">
                            <div className="business-field-grid">
                                <EditorTextField label="Primary email" value={productState.email} onChange={(value) => updateField("email", value)} error={errors.email} type="email" inputMode="email" autoComplete="email"/>
                                <EditorTextField label="Primary phone" value={productState.phoneNumber} onChange={(value) => updateField("phoneNumber", value)} type="tel" inputMode="tel" autoComplete="tel"/>
                                <EditorTextField label="Website" value={productState.website} onChange={(value) => updateField("website", value)} error={errors.website} inputMode="url" autoComplete="url"/>
                                <EditorTextField label="Location" value={productState.city} onChange={(value) => updateField("city", value)} autoComplete="address-level2"/>
                                {showOptional.email2 && <OptionalField label="Additional email 2" value={productState.email2} error={errors.email2} onChange={(value) => updateField("email2", value)} onRemove={() => { updateField("email2", ""); setShowOptional((prev) => ({...prev, email2: false})); }}/>}
                                {showOptional.email3 && <OptionalField label="Additional email 3" value={productState.email3} error={errors.email3} onChange={(value) => updateField("email3", value)} onRemove={() => { updateField("email3", ""); setShowOptional((prev) => ({...prev, email3: false})); }}/>}
                                {showOptional.phoneNumber2 && <OptionalField label="Additional phone 2" value={productState.phoneNumber2} onChange={(value) => updateField("phoneNumber2", value)} onRemove={() => { updateField("phoneNumber2", ""); setShowOptional((prev) => ({...prev, phoneNumber2: false})); }}/>}
                                {showOptional.phoneNumber3 && <OptionalField label="Additional phone 3" value={productState.phoneNumber3} onChange={(value) => updateField("phoneNumber3", value)} onRemove={() => { updateField("phoneNumber3", ""); setShowOptional((prev) => ({...prev, phoneNumber3: false})); }}/>}
                                {showOptional.website2 && <OptionalField label="Secondary website" value={productState.website2} error={errors.website2} onChange={(value) => updateField("website2", value)} onRemove={() => { updateField("website2", ""); setShowOptional((prev) => ({...prev, website2: false})); }}/>}
                                <EditorTextField label="Street address" value={productState.address} onChange={(value) => updateField("address", value)} autoComplete="street-address"/>
                                <EditorTextField label="Street address 2" value={productState.address2} onChange={(value) => updateField("address2", value)}/>
                                <EditorTextField label="Zip code" value={productState.zipCode} onChange={(value) => updateField("zipCode", value)} autoComplete="postal-code"/>
                                <EditorTextField label="Country" value={productState.country} onChange={(value) => updateField("country", value)} autoComplete="country-name"/>
                            </div>
                            <div className="business-inline-actions">
                                {!showOptional.email2 && <button type="button" onClick={() => setShowOptional((prev) => ({...prev, email2: true}))}>+ Add another email</button>}
                                {!showOptional.phoneNumber2 && <button type="button" onClick={() => setShowOptional((prev) => ({...prev, phoneNumber2: true}))}>+ Add another phone</button>}
                                {!showOptional.website2 && <button type="button" onClick={() => setShowOptional((prev) => ({...prev, website2: true}))}>+ Add another website</button>}
                            </div>
                        </EditorSection>

                        <EditorSection number="03" eyebrow="COMPANY" title="Professional context">
                            <div className="business-company-grid">
                                <div className="business-upload-tile business-upload-tile-square">
                                    <strong>{logoUploadState === "failed" ? "Logo upload failed" : "Company logo"}</strong>
                                    <ImageAssetUpload
                                        value={logoImageAssets}
                                        onChange={updateCompanyLogo}
                                        storageFolder={DB_STORAGE.BABY_JOURNAL}
                                        storagePath={productId ? `images/logo-${productId}` : undefined}
                                        shape="square"
                                        label="Company logo"
                                        className="business-logo-uploader"
                                    />
                                </div>
                                <div className="business-field-grid">
                                    <EditorTextField label="Company name" value={productState.companyName} onChange={(value) => updateField("companyName", value)} autoComplete="organization"/>
                                    <EditorTextField label="Registration number" value={productState.companyRegNumber} onChange={(value) => updateField("companyRegNumber", value)}/>
                                    <EditorTextField label="Company phone" value={productState.companyPhoneNumber} onChange={(value) => updateField("companyPhoneNumber", value)} type="tel" inputMode="tel"/>
                                    <EditorTextField label="Company city" value={productState.companyCity} onChange={(value) => updateField("companyCity", value)}/>
                                    <EditorTextField className="wide" label="Company address" value={productState.companyAddress} onChange={(value) => updateField("companyAddress", value)}/>
                                    <EditorTextField label="Company country" value={productState.companyCountry} onChange={(value) => updateField("companyCountry", value)}/>
                                    <EditorTextField className="wide" label="Company description" value={productState.companyAbout} onChange={(value) => updateField("companyAbout", value)} multiline minRows={2}/>
                                </div>
                            </div>
                        </EditorSection>

                        <EditorSection number="04" eyebrow="SOCIAL" title="Selected networks">
                            <div className="business-social-grid">
                                <SocialField icon="in" label="LinkedIn" value={productState.linkedIn} onChange={(value) => updateField("linkedIn", value)} error={errors.linkedIn}/>
                                <SocialField icon={<InstagramIcon/>} label="Instagram" value={productState.instagram} onChange={(value) => updateField("instagram", value)} error={errors.instagram}/>
                                <SocialField icon={<FacebookIcon/>} label="Facebook" value={productState.facebook} onChange={(value) => updateField("facebook", value)} error={errors.facebook}/>
                                <SocialField icon={<YouTubeIcon/>} label="YouTube" value={productState.youtube} onChange={(value) => updateField("youtube", value)} error={errors.youtube}/>
                                <SocialField icon={<TikTokIcon/>} label="TikTok" value={productState.tiktok} onChange={(value) => updateField("tiktok", value)} error={errors.tiktok}/>
                            </div>
                        </EditorSection>

                        <EditorSection number="05" eyebrow="DOCUMENT" title="Share a useful file">
                            <label className={`business-document-upload ${cvUploadState}`}>
                                <input type="file" accept="application/pdf,.pdf" onChange={uploadCV} disabled={saveState === "saving" || cvUploadState === "uploading"}/>
                                <DescriptionRoundedIcon/>
                                <strong>{productState.businessFile || "Add CV or profile PDF"}</strong>
                                <small>{cvUploadState === "uploading" ? "Uploading PDF" : cvUploadState === "failed" ? "PDF upload failed. Try again." : productState.cv ? "Ready · Replace" : "PDF only"}</small>
                            </label>
                        </EditorSection>

                        <div className="business-save-bar" aria-live="polite">
                            <span>{saveMessage}</span>
                            <AppButton type="submit" variant="contained" disabled={saveState === "saving" || cvUploadState === "uploading"} endIcon={saveState === "saving" ? <CircularProgress size={18} color="inherit"/> : <ArrowForwardRoundedIcon/>}>
                                Save changes
                            </AppButton>
                        </div>
                    </form>
                </main>
            </Box>
        </PageShell>
    );
}

function BusinessCardEditorState({state, onRetry}: {state: "loading" | "not-found" | "error"; onRetry?: () => void}) {
    return (
        <PageShell bleed className="business-editor-shell">
            <div className="business-editor-state" role={state === "loading" ? undefined : "alert"}>
                {state === "loading" ? (
                    <LoadingPanel text="Loading business card editor"/>
                ) : (
                    <>
                        <FlexPayzLogo/>
                        <h1>{state === "not-found" ? "Device not found" : "Business Card unavailable"}</h1>
                        <p>Return to My Devices and try again.</p>
                        {state === "error" && <AppButton onClick={onRetry}>Retry</AppButton>}
                    </>
                )}
            </div>
        </PageShell>
    );
}

function BusinessCardCompletion({completion}: {completion: number}) {
    return (
        <section className="business-completion-card" aria-label="Profile completion">
            <div>
                <CheckRoundedIcon/>
                <strong>Profile strength</strong>
                <span>{completion >= 80 ? "Strong foundation" : "Complete the essentials"}</span>
            </div>
            <div className="business-completion-meter" aria-hidden="true"><i style={{transform: `scaleX(${completion / 100})`}}/></div>
            <strong>{completion}%</strong>
        </section>
    );
}

function EditorSection({number, eyebrow, title, children}: {number: string; eyebrow: string; title: string; children: ReactNode}) {
    return (
        <section className="business-editor-section">
            <p><span>{number}</span> · {eyebrow}</p>
            <h2>{title}</h2>
            {children}
        </section>
    );
}

type EditorTextFieldProps = {
    label: string;
    value: string;
    onChange: (value: string) => void;
    error?: string;
    helperText?: string;
    type?: string;
    inputMode?: "text" | "email" | "tel" | "url";
    autoComplete?: string;
    multiline?: boolean;
    minRows?: number;
    className?: string;
};

function EditorTextField({label, value, onChange, error, helperText, className, ...props}: EditorTextFieldProps) {
    return (
        <TextField
            {...props}
            className={className}
            label={label}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            error={Boolean(error)}
            helperText={error || helperText}
            variant="outlined"
            size="small"
            fullWidth
        />
    );
}

function OptionalField({onRemove, ...fieldProps}: EditorTextFieldProps & {onRemove: () => void}) {
    return (
        <div className="business-optional-field">
            <EditorTextField {...fieldProps}/>
            <button type="button" onClick={onRemove}>Remove</button>
        </div>
    );
}

function SocialField({icon, label, value, onChange, error}: {icon: ReactNode; label: string; value: string; onChange: (value: string) => void; error?: string}) {
    return (
        <div className="business-social-field">
            <span aria-hidden="true">{icon}</span>
            <EditorTextField label={label} value={value} onChange={onChange} error={error} inputMode="url"/>
        </div>
    );
}

function validateBusinessCard(product: Product) {
    const errors: Record<string, string> = {};

    ["email", "email2", "email3"].forEach((field) => {
        if (!isValidEmail(product[field as keyof Product] as string)) {
            errors[field] = "Enter a valid email address.";
        }
    });

    ["website", "website2", "linkedIn", "instagram", "facebook", "youtube", "tiktok"].forEach((field) => {
        if (!isValidUrlDraft(product[field as keyof Product] as string)) {
            errors[field] = "Enter a valid URL.";
        }
    });

    if (product.about.length > ABOUT_LIMIT) {
        errors.about = `Keep About to ${ABOUT_LIMIT} characters before saving.`;
    }

    return errors;
}
