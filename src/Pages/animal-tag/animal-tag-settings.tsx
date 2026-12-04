import React, {useContext} from "react";
import {useLocation} from 'react-router';
import {useQuery} from '@tanstack/react-query';
import {animalTagOptions} from '../../query/animalTag';
import {AnimalTagConfig} from './config';
import {AppButton, LoadingPanel} from '../../components/design-system';
import {SettingsHeader} from '../manage-device';
import {AnimalTagInformationContextProvider} from "./useAnimalTagInformation";
import {AnimalTagHandlerContext, AnimalTagHandlerContextProvider} from "./useAnimalTagHandler";
import {SaveButton} from "./save-button";
import {DB_STORAGE} from "../../components/baby-journal-settings";
import "./styles.css"
import {onChangeWrapper} from "../../utils";
import {Alert, InputLabel, Switch, TextField} from "@mui/material";
import ReactPhoneInput from 'react-phone-input-material-ui';
import {ProfileUpload} from "../../components/profile-upload";


export function AnimalTagSettingsWrapper() {
    const {search} = useLocation();
    const productId = new URLSearchParams(search).get('product_id') || '';
    const query = useQuery(animalTagOptions(productId));
    if (!productId) return <Alert severity="info">Device not found.</Alert>;
    if (!query.data) return query.isError ? <Alert severity="error">Could not load animal tag. <AppButton onClick={() => void query.refetch()}>Retry</AppButton></Alert> : <LoadingPanel text="Loading animal tag"/>;
    return <div style={{position: "relative", maxWidth: "1000px", margin: "0 auto"}}>
        {query.isError && <Alert severity="error">Could not refresh animal tag. Your changes are still here. <AppButton onClick={() => void query.refetch()}>Retry</AppButton></Alert>}
        <AnimalTagInformationContextProvider key={productId} productId={productId} serverTag={query.data as AnimalTagConfig}>
            <AnimalTagHandlerContextProvider>
                <SettingsHeader productId={productId}/>
                <AnimalTagSettings/>
                <SaveButton/>
            </AnimalTagHandlerContextProvider>
        </AnimalTagInformationContextProvider>
    </div>;
}

function AnimalTagSettings() {
    const {
        name,
        age,
        breed,
        color,
        height,
        weight,
        ownerMessage,
        contact,
        photo,
        gender,
        isLost
    } = useContext(AnimalTagHandlerContext)!
    return <div className={"settings-box"}>
        <h1>About</h1>
        <ProfileUpload value={photo.value} onChange={photo.onChange}
                       storageFolder={DB_STORAGE.ANIMAL_TAG}
                       shape="square"
                       label="Animal photo"/>
        <InputLabel>Is your animal lost?</InputLabel>
        <Switch checked={isLost.value} onChange={(event, checked) => isLost.onChange(checked)}/>
        <TextField label={'Name'} placeholder={"Name"} value={name.value} className={"textfield"}
                   onChange={onChangeWrapper(name)} variant={"outlined"} size={"small"}/>
        <TextField label={'Age'} placeholder={"Age"} value={age.value} className={"textfield"}
                   onChange={onChangeWrapper(age)} variant={"outlined"} size={"small"}/>
        <TextField label={'Breed'} placeholder={"Breed"} value={breed.value} className={"textfield"}
                   onChange={onChangeWrapper(breed)} variant={"outlined"} size={"small"}/>
        <TextField label={'Color'} placeholder={"Color"} value={color.value} className={"textfield"}
                   onChange={onChangeWrapper(color)} variant={"outlined"} size={"small"}/>
        <TextField label={'Height'} placeholder={"Height"} value={height.value} className={"textfield"}
                   onChange={onChangeWrapper(height)} variant={"outlined"} size={"small"}/>
        <TextField label={'Weight'} placeholder={"Weight"} value={weight.value} className={"textfield"}
                   onChange={onChangeWrapper(weight)} variant={"outlined"} size={"small"}/>
        <TextField label={'Owner Message'} placeholder={"Owner Message"} value={ownerMessage.value}
                   className={"textfield"} onChange={onChangeWrapper(ownerMessage)} variant={"outlined"}
                   size={"small"} multiline minRows={3} maxRows={7}/>

        <h1>Contact</h1>
        <TextField label={'Name'} placeholder={"Name"} value={contact.name.value} className={"textfield"}
                   onChange={onChangeWrapper(contact.name)} variant={"outlined"} size={"small"}/>
        <ReactPhoneInput enableAreaCodes country={"gb"} value={contact.phone.value}
                         onChange={contact.phone.onChange} component={TextField} containerClass={"textfield"}
                         inputProps={{size: "small"}}/>
        <TextField label={'Address'} placeholder={"Address"} value={contact.address.value} className={"textfield"}
                   onChange={onChangeWrapper(contact.address)} variant={"outlined"} size={"small"}/>
        <TextField label={'Email'} placeholder={"Email"} value={contact.email.value} className={"textfield"}
                   onChange={onChangeWrapper(contact.email)} variant={"outlined"} size={"small"}/>
    </div>
}
