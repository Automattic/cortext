<?php
/**
 * Reads GitHub's alerts (`> [!NOTE]`) in a Markdown file.
 *
 * CommonMark reads an alert as a quote that starts with `[!NOTE]`. This
 * takes the marker out and marks the quote with `data-md-alert`, which
 * `HtmlToBlocks` turns into a callout, the way it already does with the
 * alerts GitHub renders. The callout remembers the marker as written, so
 * the file gets the alert back.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use League\CommonMark\Event\DocumentParsedEvent;
use League\CommonMark\Extension\CommonMark\Node\Block\BlockQuote;
use League\CommonMark\Node\Block\Paragraph;
use League\CommonMark\Node\Inline\Newline;
use League\CommonMark\Node\Inline\Text;

final class Alerts {

	/** Alert types GitHub knows. */
	public const TYPES = array( 'note', 'tip', 'important', 'warning', 'caution' );

	/**
	 * Marks the alerts of a parsed document.
	 *
	 * @param DocumentParsedEvent $event Parsed document.
	 */
	public function __invoke( DocumentParsedEvent $event ): void {
		$quotes = array();
		foreach ( $event->getDocument()->iterator() as $node ) {
			if ( $node instanceof BlockQuote ) {
				$quotes[] = $node;
			}
		}
		foreach ( $quotes as $quote ) {
			$this->mark( $quote );
		}
	}

	/**
	 * Marks a quote that opens with an alert marker on a line of its own.
	 *
	 * @param BlockQuote $quote Quote.
	 */
	private function mark( BlockQuote $quote ): void {
		$paragraph = $quote->firstChild();
		$text      = $paragraph instanceof Paragraph ? $paragraph->firstChild() : null;
		if ( ! $text instanceof Text || ! preg_match( '/^\[!(' . implode( '|', self::TYPES ) . ')\]$/i', $text->getLiteral(), $match ) ) {
			return;
		}
		$after = $text->next();
		if ( null !== $after && ! $after instanceof Newline ) {
			return;
		}

		$quote->data->set( 'attributes/data-md-alert', $match[1] );
		$text->detach();
		$after?->detach();
		if ( null === $paragraph->firstChild() ) {
			$paragraph->detach();
		}
	}
}
