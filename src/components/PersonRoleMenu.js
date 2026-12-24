import {
	DropdownMenu,
	MenuGroup,
	MenuItem,
	MenuItemsChoice,
} from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import { chevronDown } from '@wordpress/icons';

import {
	FOLLOW_BLOG,
	roleDescription,
	roleLabel,
	rolesToGive,
} from './peopleRoles';

/**
 * Someone's role, with a menu to change it. Each role says what it can do.
 *
 * @param {Object}   props
 * @param {Object}   props.item              The person's place in the workspace.
 * @param {string[]} props.give              Roles the current user may give.
 * @param {boolean}  props.isBlogRoleIgnored Whether only added people get in.
 * @param {boolean}  props.isBusy            Whether a change is being saved.
 * @param {Function} props.onChange          Takes the role picked, or `FOLLOW_BLOG`.
 */
export default function PersonRoleMenu( {
	item,
	give,
	isBlogRoleIgnored,
	isBusy,
	onChange,
} ) {
	const canFollowBlog =
		! isBlogRoleIgnored &&
		item.source === 'chosen' &&
		give.includes( item.fromBlog );
	return (
		<DropdownMenu
			className="cortext-people-pane__role"
			icon={ chevronDown }
			text={ roleLabel( item.role ) }
			label={ sprintf(
				/* translators: 1: person's name, 2: role */
				__( 'Role of %1$s: %2$s', 'cortext' ),
				item.person.name,
				roleLabel( item.role )
			) }
			toggleProps={ {
				size: 'compact',
				iconPosition: 'right',
				showTooltip: false,
				isBusy,
				disabled: isBusy,
				accessibleWhenDisabled: true,
			} }
			popoverProps={ { placement: 'bottom-start' } }
			menuProps={ { className: 'cortext-people-role-menu' } }
		>
			{ ( { onClose } ) => {
				const pick = ( role ) => {
					onClose();
					onChange( role );
				};
				return (
					<>
						<MenuGroup>
							<MenuItemsChoice
								choices={ rolesToGive( give ).map(
									( role ) => ( {
										value: role,
										label: roleLabel( role ),
										info: roleDescription( role ),
									} )
								) }
								value={ item.role }
								onSelect={ pick }
							/>
						</MenuGroup>
						{ canFollowBlog && (
							<MenuGroup>
								<MenuItem
									info={ sprintf(
										/* translators: 1: WordPress role, 2: role in Cortext */
										__(
											'%1$s on the blog. Gives them: %2$s.',
											'cortext'
										),
										item.blogRole ||
											__( 'No role', 'cortext' ),
										roleLabel( item.fromBlog )
									) }
									onClick={ () => pick( FOLLOW_BLOG ) }
								>
									{ __( 'Reset to blog role', 'cortext' ) }
								</MenuItem>
							</MenuGroup>
						) }
					</>
				);
			} }
		</DropdownMenu>
	);
}
