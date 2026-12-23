<?php
/**
 * Reads a line that is a comment, `[//]: # (like this)`, as a block of its
 * own (see `Comments`).
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use League\CommonMark\Extension\CommonMark\Node\Block\HtmlBlock;
use League\CommonMark\Parser\Block\AbstractBlockContinueParser;
use League\CommonMark\Parser\Block\BlockContinue;
use League\CommonMark\Parser\Block\BlockContinueParserInterface;
use League\CommonMark\Parser\Cursor;

final class CommentLine extends AbstractBlockContinueParser {

	private HtmlBlock $block;

	/**
	 * Holds the line as typed.
	 *
	 * @param string $line Line.
	 */
	public function __construct( string $line ) {
		$this->block = new HtmlBlock( HtmlBlock::TYPE_7_MISC_ELEMENT );
		$this->block->setLiteral( $line );
	}

	public function getBlock(): HtmlBlock {
		return $this->block;
	}

	/**
	 * It ends with its line.
	 *
	 * @param Cursor                       $cursor Next line.
	 * @param BlockContinueParserInterface $active Block being read.
	 */
	public function tryContinue( Cursor $cursor, BlockContinueParserInterface $active ): ?BlockContinue {
		return BlockContinue::none();
	}
}
