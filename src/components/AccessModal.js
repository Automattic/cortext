import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	Modal,
	Notice,
	RadioControl,
	Spinner,
} from '@wordpress/components';
import { useEffect, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';

import { roleLabel } from './peopleRoles';

const PATH = '/cortext/v1/workspace/access';

const KEEP = 'keep';
const LEAVE_OUT = 'leave-out';

function explanation( onlyAdded, total ) {
	if ( onlyAdded ) {
		return total
			? sprintf(
					/* translators: %d: number of people */
					_n(
						'%d person gets in only because of their role on the site:',
						'%d people get in only because of their role on the site:',
						total,
						'cortext'
					),
					total
			  )
			: __(
					'Nobody loses access now. People who join the site later stay out until you add them.',
					'cortext'
			  );
	}
	return total
		? sprintf(
				/* translators: %d: number of people */
				_n(
					'%d more person will get in, with their role on the site:',
					'%d more people will get in, with their role on the site:',
					total,
					'cortext'
				),
				total
		  )
		: __(
				'Nobody new gets in now. People who join the site later will, if they can publish on it.',
				'cortext'
		  );
}

/**
 * Asks before changing who can open the workspace, naming the people it lets
 * in or leaves out.
 *
 * @param {Object}   props
 * @param {boolean}  props.onlyAdded What it changes to: whether only added
 *                                   people get in.
 * @param {Function} props.onClose   Closes the modal.
 * @param {Function} props.onChanged Takes the new value once it's saved.
 */
export default function AccessModal( { onlyAdded, onClose, onChanged } ) {
	const [ affected, setAffected ] = useState( null );
	const [ choice, setChoice ] = useState( KEEP );
	const [ error, setError ] = useState( null );
	const [ isSaving, setIsSaving ] = useState( false );

	useEffect( () => {
		let isCurrent = true;
		apiFetch( { path: PATH } )
			.then( ( data ) => isCurrent && setAffected( data ) )
			.catch(
				( caught ) =>
					isCurrent &&
					setError(
						caught?.message ||
							__( "Couldn't load the people.", 'cortext' )
					)
			);
		return () => {
			isCurrent = false;
		};
	}, [] );

	const submit = async ( event ) => {
		event.preventDefault();
		if ( ! affected || isSaving ) {
			return;
		}
		setError( null );
		setIsSaving( true );
		try {
			await apiFetch( {
				path: PATH,
				method: 'PUT',
				data: {
					onlyAdded,
					// With nobody to ask about, the server refuses if someone
					// turned up since.
					...( onlyAdded && affected.total > 0
						? { keep: choice === KEEP }
						: {} ),
				},
			} );
			onChanged( onlyAdded );
		} catch ( caught ) {
			setError(
				caught?.message || __( "Couldn't save the change.", 'cortext' )
			);
			setIsSaving( false );
			if ( caught?.code === 'cortext_people_left_out' ) {
				// Someone turned up since the modal opened; ask about them.
				apiFetch( { path: PATH } ).then( setAffected, () => {} );
			}
		}
	};

	const total = affected?.total ?? 0;
	const unlisted = total - ( affected?.people.length ?? 0 );
	return (
		<Modal
			className="cortext-people-access"
			title={
				onlyAdded
					? __( 'Let in only people you add?', 'cortext' )
					: __( 'Let in everyone who can write?', 'cortext' )
			}
			onRequestClose={ onClose }
			size="medium"
		>
			<form className="cortext-add-people__form" onSubmit={ submit }>
				{ ! affected && ! error && <Spinner /> }
				{ affected && (
					<p className="cortext-people-access__text">
						{ explanation( onlyAdded, total ) }
					</p>
				) }
				{ total > 0 && (
					<ul
						className="cortext-people-access__people"
						aria-label={ __( 'People', 'cortext' ) }
						// Scrolls when long, so the keyboard has to reach it.

						tabIndex={ 0 }
					>
						{ affected.people.map( ( { person, role } ) => (
							<li key={ person.id }>
								<span>{ person.name }</span>
								<span className="cortext-people-access__role">
									{ roleLabel( role ) }
								</span>
							</li>
						) ) }
						{ unlisted > 0 && (
							<li>
								{ sprintf(
									/* translators: %d: number of people not listed */
									_n(
										'and %d more',
										'and %d more',
										unlisted,
										'cortext'
									),
									unlisted
								) }
							</li>
						) }
					</ul>
				) }
				{ onlyAdded && total > 0 && (
					<RadioControl
						label={ __( 'What happens to them', 'cortext' ) }
						selected={ choice }
						options={ [
							{
								value: KEEP,
								label: __( 'Keep them', 'cortext' ),
								description: __(
									'They keep the role they have now.',
									'cortext'
								),
							},
							{
								value: LEAVE_OUT,
								label: __( 'Leave them out', 'cortext' ),
								description: __(
									'They lose access right away. You can add them later.',
									'cortext'
								),
							},
						] }
						onChange={ setChoice }
					/>
				) }
				{ ! onlyAdded && affected && (
					<p className="cortext-people-access__text">
						{ __(
							'Anyone you gave “No access” stays out.',
							'cortext'
						) }
					</p>
				) }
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
						disabled={ ! affected }
						accessibleWhenDisabled
						isBusy={ isSaving }
						__next40pxDefaultSize
					>
						{ __( 'Save', 'cortext' ) }
					</Button>
				</div>
			</form>
		</Modal>
	);
}
