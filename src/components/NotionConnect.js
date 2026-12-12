import { __, sprintf } from '@wordpress/i18n';
import { useState } from '@wordpress/element';
import {
	Button,
	DropdownMenu,
	MenuGroup,
	MenuItem,
	Notice,
	TextControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { moreHorizontal } from '@wordpress/icons';

const INTEGRATIONS_URL = 'https://www.notion.so/profile/integrations';

/**
 * One numbered step of a guided flow.
 *
 * @param {Object}  props
 * @param {number}  props.number   Step number.
 * @param {string}  props.title    What to do.
 * @param {Object=} props.children How to do it.
 */
export function Step( { number, title, children } ) {
	return (
		<li className="cortext-import-connect__step">
			<span className="cortext-import-connect__number" aria-hidden="true">
				{ number }
			</span>
			<VStack spacing={ 1 } alignment="left">
				<Heading level={ 4 }>{ title }</Heading>
				{ children }
			</VStack>
		</li>
	);
}

/**
 * The steps to get a Notion integration secret, then the field to paste it.
 * `onSave` rejects with the server's error, which shows under the field.
 *
 * @param {Object}    props
 * @param {Function}  props.onSave   Saves the secret; returns a promise.
 * @param {Function=} props.onCancel Shown as Cancel when changing a secret.
 */
export function NotionConnectForm( { onSave, onCancel } ) {
	const [ value, setValue ] = useState( '' );
	const [ isSaving, setIsSaving ] = useState( false );
	const [ error, setError ] = useState( null );
	const trimmed = value.trim();
	const handleSubmit = ( event ) => {
		event.preventDefault();
		if ( ! trimmed || isSaving ) {
			return;
		}
		setIsSaving( true );
		setError( null );
		// On success the pane swaps this form out, so only the failure
		// path needs to reset local state.
		onSave( trimmed ).catch( ( err ) => {
			setIsSaving( false );
			setError( err?.message ?? String( err ) );
		} );
	};

	return (
		<form className="cortext-import-pane__form" onSubmit={ handleSubmit }>
			<VStack spacing={ 2 } alignment="left">
				<Heading level={ 2 }>
					{ __( 'Connect Notion', 'cortext' ) }
				</Heading>
				<Text variant="muted">
					{ __(
						'Three quick steps in Notion, then paste the secret here.',
						'cortext'
					) }
				</Text>
			</VStack>
			<ol className="cortext-import-connect">
				<Step
					number={ 1 }
					title={ __( 'Create an integration', 'cortext' ) }
				>
					<Text variant="muted">
						{ __(
							'Open Notion’s integrations page and create an internal one for your workspace. Any name works, like “Cortext”.',
							'cortext'
						) }
					</Text>
					<Button
						className="cortext-import-connect__link"
						variant="secondary"
						size="compact"
						href={ INTEGRATIONS_URL }
						target="_blank"
						rel="noopener noreferrer"
					>
						{ __( 'Open Notion integrations ↗', 'cortext' ) }
					</Button>
				</Step>
				<Step number={ 2 } title={ __( 'Copy its secret', 'cortext' ) }>
					<Text variant="muted">
						{ __(
							'Under Configuration, copy the Internal Integration Secret.',
							'cortext'
						) }
					</Text>
				</Step>
				<Step
					number={ 3 }
					title={ __( 'Share your pages with it', 'cortext' ) }
				>
					<Text variant="muted">
						{ __(
							'In Notion, open each top-level page you want to import, then ••• → Connections and pick your integration. Pages and collections inside are imported too.',
							'cortext'
						) }
					</Text>
				</Step>
				<li className="cortext-import-connect__step">
					<span
						className="cortext-import-connect__number"
						aria-hidden="true"
					>
						4
					</span>
					<VStack
						spacing={ 3 }
						alignment="left"
						className="cortext-import-connect__field"
					>
						<TextControl
							__nextHasNoMarginBottom
							__next40pxDefaultSize
							label={ __( 'Integration secret', 'cortext' ) }
							help={ __(
								'Cortext keeps it on your site, just for you, and never shows it again.',
								'cortext'
							) }
							type="password"
							value={ value }
							onChange={ setValue }
							autoComplete="off"
							spellCheck={ false }
						/>
						{ error && (
							<Notice status="error" isDismissible={ false }>
								{ error }
							</Notice>
						) }
						<HStack justify="flex-start">
							<Button
								__next40pxDefaultSize
								variant="primary"
								type="submit"
								disabled={ ! trimmed || isSaving }
								isBusy={ isSaving }
							>
								{ __( 'Connect to Notion', 'cortext' ) }
							</Button>
							{ onCancel && (
								<Button
									__next40pxDefaultSize
									variant="tertiary"
									onClick={ onCancel }
								>
									{ __( 'Cancel', 'cortext' ) }
								</Button>
							) }
						</HStack>
					</VStack>
				</li>
			</ol>
		</form>
	);
}

/**
 * Which Notion workspace the import reads from, with a menu to change the
 * secret or disconnect.
 *
 * @param {Object}   props
 * @param {string=}  props.workspaceName Name Notion gives the workspace.
 * @param {Function} props.onChangeToken Shows the form again.
 * @param {Function} props.onDisconnect  Forgets the saved secret.
 */
export function NotionConnection( {
	workspaceName,
	onChangeToken,
	onDisconnect,
} ) {
	return (
		<HStack
			className="cortext-import-connection"
			justify="flex-end"
			expanded={ false }
			spacing={ 1 }
		>
			<span
				className="cortext-import-connection__dot"
				aria-hidden="true"
			/>
			<Text>
				{ workspaceName
					? sprintf(
							/* translators: %s: Notion workspace name */
							__( 'Connected to %s', 'cortext' ),
							workspaceName
					  )
					: __( 'Connected to Notion', 'cortext' ) }
			</Text>
			<DropdownMenu
				icon={ moreHorizontal }
				label={ __( 'Notion connection', 'cortext' ) }
				toggleProps={ { size: 'compact' } }
			>
				{ ( { onClose } ) => (
					<MenuGroup>
						<MenuItem
							onClick={ () => {
								onChangeToken();
								onClose();
							} }
						>
							{ __( 'Change secret…', 'cortext' ) }
						</MenuItem>
						<MenuItem
							isDestructive
							onClick={ () => {
								onDisconnect();
								onClose();
							} }
						>
							{ __( 'Disconnect', 'cortext' ) }
						</MenuItem>
					</MenuGroup>
				) }
			</DropdownMenu>
		</HStack>
	);
}
