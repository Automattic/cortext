import apiFetch from '@wordpress/api-fetch';
import { speak } from '@wordpress/a11y';
import {
	Button,
	Modal,
	Notice,
	SearchControl,
	SelectControl,
	Spinner,
	TextControl,
} from '@wordpress/components';
import { useDebounce, useInstanceId } from '@wordpress/compose';
import { useEffect, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { addQueryArgs, isEmail } from '@wordpress/url';

import {
	ROLE_AUTHOR,
	ROLE_NONE,
	roleDescription,
	roleLabel,
	rolesToGive,
} from './peopleRoles';

const RESULTS_SHOWN = 6;
const INVITE = 'invite';

function resultDescription( item ) {
	if ( item.role !== ROLE_NONE ) {
		return sprintf(
			/* translators: %s: role in Cortext */
			__( 'Already in Cortext: %s', 'cortext' ),
			roleLabel( item.role )
		);
	}
	return sprintf(
		/* translators: %s: email address */
		__( '%s · on the site, not in Cortext yet', 'cortext' ),
		item.person.email
	);
}

/**
 * Gives a role to someone with an account on the site, or invites someone
 * new.
 *
 * @param {Object}   props
 * @param {Object}   props.can     What the current user can do: `give`,
 *                                 `seeAccounts` and `invite`.
 * @param {Function} props.onClose Closes the modal.
 * @param {Function} props.onAdded Takes the person's place in the workspace
 *                                 and whether they were invited.
 */
export default function AddPeopleModal( { can, onClose, onAdded } ) {
	const [ text, setText ] = useState( '' );
	// The search the results below are for.
	const [ results, setResults ] = useState( { search: '', people: [] } );
	const [ picked, setPicked ] = useState( null );
	const [ role, setRole ] = useState( ROLE_AUTHOR );
	const [ error, setError ] = useState( null );
	const [ isSaving, setIsSaving ] = useState( false );
	const [ search, setSearch ] = useState( '' );
	const setSearchSoon = useDebounce( setSearch, 250 );
	const name = useInstanceId( AddPeopleModal, 'cortext-add-people' );

	const typed = text.trim();
	useEffect( () => {
		if ( ! can.seeAccounts || ! search ) {
			setResults( { search, people: [] } );
			return;
		}
		let isCurrent = true;
		apiFetch( {
			path: addQueryArgs( '/cortext/v1/workspace/people', {
				access: 'everyone',
				search,
				per_page: RESULTS_SHOWN,
			} ),
		} )
			.then( ( { people } ) => {
				if ( isCurrent ) {
					setResults( { search, people } );
					speak(
						sprintf(
							/* translators: %d: number of people found */
							_n(
								'%d person found.',
								'%d people found.',
								people.length,
								'cortext'
							),
							people.length
						)
					);
				}
			} )
			.catch( ( caught ) => {
				if ( isCurrent ) {
					setResults( { search, people: [] } );
					setError(
						caught?.message ||
							__( "Couldn't search people.", 'cortext' )
					);
				}
			} );
		return () => {
			isCurrent = false;
		};
	}, [ search, can.seeAccounts ] );

	const isSearching = can.seeAccounts && results.search !== typed;
	// People who can be added come first.
	const people =
		typed && ! isSearching
			? [ ...results.people ].sort(
					( a, b ) =>
						( a.role !== ROLE_NONE ) - ( b.role !== ROLE_NONE )
			  )
			: [];
	const canInviteTyped =
		can.invite &&
		! isSearching &&
		isEmail( typed ) &&
		! people.some(
			( { person } ) =>
				person.email?.toLowerCase() === typed.toLowerCase()
		);
	const options = [
		...people.map( ( item ) => ( {
			value: String( item.person.id ),
			label: item.person.name,
			description: resultDescription( item ),
			isDisabled: item.role !== ROLE_NONE || ! item.canChange,
		} ) ),
		...( canInviteTyped
			? [
					{
						value: INVITE,
						label: sprintf(
							/* translators: %s: email address */
							__( 'Invite %s', 'cortext' ),
							typed
						),
						description: __(
							"Creates an account that can't write on the blog and emails them a link to choose a password.",
							'cortext'
						),
					},
			  ]
			: [] ),
	];
	const open = options.filter( ( { isDisabled } ) => ! isDisabled );
	// With a single choice there's nothing to pick.
	const choice =
		open.find( ( { value } ) => value === picked ) ??
		( open.length === 1 ? open[ 0 ] : null );
	const isInviting = choice?.value === INVITE;

	const submit = async ( event ) => {
		event.preventDefault();
		if ( ! choice || isSaving ) {
			return;
		}
		setError( null );
		setIsSaving( true );
		try {
			const item = await apiFetch(
				isInviting
					? {
							path: '/cortext/v1/workspace/people/invitations',
							method: 'POST',
							data: { email: typed, role },
					  }
					: {
							path: `/cortext/v1/workspace/people/${ choice.value }`,
							method: 'PUT',
							data: { role },
					  }
			);
			onAdded( item, isInviting );
		} catch ( caught ) {
			setError(
				caught?.message || __( "Couldn't add them.", 'cortext' )
			);
			setIsSaving( false );
		}
	};

	const field = {
		label: can.seeAccounts
			? __( 'Name or email', 'cortext' )
			: __( 'Email', 'cortext' ),
		value: text,
		onChange: ( value ) => {
			setText( value );
			setPicked( null );
			setError( null );
			setSearchSoon( value.trim() );
		},
		autoComplete: 'off',
		__nextHasNoMarginBottom: true,
	};

	return (
		<Modal
			className="cortext-add-people"
			title={ __( 'Add people', 'cortext' ) }
			onRequestClose={ onClose }
			focusOnMount="firstInputElement"
			size="medium"
		>
			<form className="cortext-add-people__form" onSubmit={ submit }>
				{ can.seeAccounts ? (
					<SearchControl
						{ ...field }
						hideLabelFromVision={ false }
						placeholder=""
						help={
							can.invite
								? __(
										'Search the people with an account on this site, or type the email of someone new.',
										'cortext'
								  )
								: __(
										'Search the people with an account on this site.',
										'cortext'
								  )
						}
					/>
				) : (
					<TextControl
						{ ...field }
						type="email"
						__next40pxDefaultSize
					/>
				) }
				{ typed && isSearching && <Spinner /> }
				{ options.length > 0 && (
					<fieldset className="cortext-add-people__results">
						<legend className="screen-reader-text">
							{ __( 'Who to add', 'cortext' ) }
						</legend>
						{ options.map( ( option ) => {
							const id = `${ name }-${ option.value }`;
							return (
								<div
									key={ option.value }
									className="cortext-add-people__result"
								>
									<input
										type="radio"
										id={ id }
										aria-describedby={ `${ id }-description` }
										name={ name }
										value={ option.value }
										checked={
											choice?.value === option.value
										}
										disabled={ option.isDisabled }
										onChange={ () =>
											setPicked( option.value )
										}
									/>
									<div className="cortext-add-people__result-text">
										<label
											className="cortext-add-people__result-name"
											htmlFor={ id }
										>
											{ option.label }
										</label>
										<span
											id={ `${ id }-description` }
											className="cortext-add-people__result-description"
										>
											{ option.description }
										</span>
									</div>
								</div>
							);
						} ) }
					</fieldset>
				) }
				{ typed &&
					! isSearching &&
					options.length === 0 &&
					can.seeAccounts && (
						<p className="cortext-add-people__empty">
							{ can.invite
								? __(
										'Nobody on this site matches. Type their whole email to invite them.',
										'cortext'
								  )
								: __(
										'Nobody on this site matches. New accounts are created by whoever runs the site.',
										'cortext'
								  ) }
						</p>
					) }
				<SelectControl
					label={ __( 'Role in Cortext', 'cortext' ) }
					value={ role }
					options={ rolesToGive( can.give )
						.filter( ( value ) => value !== ROLE_NONE )
						.map( ( value ) => ( {
							value,
							label: roleLabel( value ),
						} ) ) }
					onChange={ setRole }
					help={ roleDescription( role ) }
					__next40pxDefaultSize
					__nextHasNoMarginBottom
				/>
				{ error && (
					<Notice status="error" isDismissible={ false }>
						{ error }
					</Notice>
				) }
				<div className="cortext-add-people__actions">
					<Button
						variant="tertiary"
						onClick={ onClose }
						__next40pxDefaultSize
					>
						{ __( 'Cancel', 'cortext' ) }
					</Button>
					<Button
						variant="primary"
						type="submit"
						disabled={ ! choice }
						accessibleWhenDisabled
						isBusy={ isSaving }
						__next40pxDefaultSize
					>
						{ isInviting
							? __( 'Send invitation', 'cortext' )
							: __( 'Add', 'cortext' ) }
					</Button>
				</div>
			</form>
		</Modal>
	);
}
