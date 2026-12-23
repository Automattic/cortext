import { Button, TextareaControl } from '@wordpress/components';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { isKeyboardEvent } from '@wordpress/keycodes';

// Plain-text box for a new comment, a reply or an edit. Cmd/Ctrl+Enter sends;
// Escape cancels an edit without closing the popover around it.
export default function CommentComposer( {
	initialValue = '',
	label,
	placeholder,
	submitLabel,
	onSubmit,
	onCancel,
	focusOnMount = false,
} ) {
	const [ value, setValue ] = useState( initialValue );
	const inputRef = useRef();

	useEffect( () => {
		if ( focusOnMount ) {
			inputRef.current?.focus();
		}
	}, [ focusOnMount ] );
	const [ isBusy, setIsBusy ] = useState( false );
	const content = value.trim();
	const canSubmit = content !== '' && content !== initialValue.trim();

	const submit = async () => {
		if ( ! canSubmit || isBusy ) {
			return;
		}
		setIsBusy( true );
		const saved = await onSubmit( content );
		setIsBusy( false );
		if ( saved && ! onCancel ) {
			setValue( '' );
		}
	};

	return (
		<div className="cortext-comment-composer">
			<TextareaControl
				__nextHasNoMarginBottom
				className="cortext-comment-composer__input"
				label={ label }
				hideLabelFromVision
				placeholder={ placeholder }
				value={ value }
				rows={ 2 }
				ref={ inputRef }
				onChange={ setValue }
				onKeyDown={ ( event ) => {
					if ( isKeyboardEvent.primary( event, 'Enter' ) ) {
						event.preventDefault();
						submit();
					} else if ( event.key === 'Escape' && onCancel ) {
						event.stopPropagation();
						onCancel();
					}
				} }
			/>
			{ value !== '' || onCancel ? (
				<div className="cortext-comment-composer__actions">
					{ onCancel ? (
						<Button
							variant="tertiary"
							size="small"
							onClick={ onCancel }
						>
							{ __( 'Cancel', 'cortext' ) }
						</Button>
					) : null }
					<Button
						variant="primary"
						size="small"
						onClick={ submit }
						isBusy={ isBusy }
						disabled={ ! canSubmit || isBusy }
						accessibleWhenDisabled
					>
						{ submitLabel }
					</Button>
				</div>
			) : null }
		</div>
	);
}
