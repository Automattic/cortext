<?php
/**
 * Notes how a Markdown file wrote each block, so it's written back the
 * same way.
 *
 * Runs on the parsed document, before it becomes HTML, and marks nodes
 * written in a form other than Cortext's own with `data-md-*` attributes,
 * which `HtmlToBlocks` keeps in each block's `markdownStyle` attribute
 * (registered for the editor in `src/folder/markdownStyle.js`):
 *
 * - a bullet list's marker (`*` or `+`) or a numbered list's delimiter (`)`);
 * - a code fence's character and length (`~~~`, `````), and its info
 *   string;
 * - a heading underlined instead of hashed;
 * - emphasis and strong emphasis written with underscores.
 *
 * The approach follows Mark Bricks (https://github.com/t-hamano/mark-bricks),
 * which records the same kinds of style on its blocks; no code is taken
 * from it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use League\CommonMark\Event\DocumentParsedEvent;
use League\CommonMark\Extension\CommonMark\Node\Block\FencedCode;
use League\CommonMark\Extension\CommonMark\Node\Block\Heading;
use League\CommonMark\Extension\CommonMark\Node\Block\ListBlock;
use League\CommonMark\Extension\CommonMark\Node\Inline\Emphasis;
use League\CommonMark\Extension\CommonMark\Node\Inline\Strong;
use League\CommonMark\Node\Node;

final class SourceStyle {

	/** Block attribute that holds the style. */
	public const ATTRIBUTE = 'markdownStyle';

	/**
	 * Marks the nodes of a parsed document.
	 *
	 * @param DocumentParsedEvent $event Parsed document.
	 */
	public function __invoke( DocumentParsedEvent $event ): void {
		foreach ( $event->getDocument()->iterator() as $node ) {
			$this->mark( $node );
		}
	}

	/**
	 * Marks one node written in a form other than Cortext's own.
	 *
	 * @param Node $node Node.
	 */
	private function mark( Node $node ): void {
		if ( $node instanceof ListBlock ) {
			$data = $node->getListData();
			// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- league/commonmark property.
			$bullet = (string) $data->bulletChar;
			$marker = ListBlock::TYPE_BULLET === $data->type ? $bullet : ( ListBlock::DELIM_PAREN === $data->delimiter ? ')' : '.' );
			if ( ! in_array( $marker, array( '-', '.' ), true ) ) {
				$node->data->set( 'attributes/data-md-marker', $marker );
			}
			return;
		}

		if ( $node instanceof FencedCode ) {
			$fence = str_repeat( $node->getChar(), $node->getLength() );
			if ( '```' !== $fence ) {
				$node->data->set( 'attributes/data-md-fence', $fence );
			}
			$info = trim( (string) $node->getInfo() );
			if ( '' !== $info ) {
				$node->data->set( 'attributes/data-md-info', $info );
			}
			return;
		}

		if ( $node instanceof Heading && $node->getLevel() <= 2 && null !== $node->getStartLine() && $node->getEndLine() > $node->getStartLine() ) {
			$node->data->set( 'attributes/data-md-setext', '1' );
			return;
		}

		if ( ( $node instanceof Emphasis || $node instanceof Strong ) && str_starts_with( $node->getOpeningDelimiter(), '_' ) ) {
			$node->data->set( 'attributes/data-md-delim', $node->getOpeningDelimiter() );
		}
	}
}
