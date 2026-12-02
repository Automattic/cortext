<?php
/**
 * Tests for the to-do checkboxes on rendered pages.
 *
 * @package Cortext
 */

declare( strict_types=1 );

use Cortext\Frontend\ToDoListRenderer;
use WorDBless\BaseTestCase;

final class Test_To_Do_List_Renderer extends BaseTestCase {

	public function set_up(): void {
		parent::set_up();
		( new ToDoListRenderer() )->register();
	}

	public function tear_down(): void {
		remove_all_filters( 'render_block_core/list-item' );
		parent::tear_down();
	}

	public function test_to_dos_get_a_checkbox_with_their_state(): void {
		$html = do_blocks(
			'<!-- wp:list --><ul class="wp-block-list">'
			. '<!-- wp:list-item {"checked":true} --><li>Done <strong>here</strong></li><!-- /wp:list-item -->'
			. '<!-- wp:list-item {"checked":false} --><li>Still open</li><!-- /wp:list-item -->'
			. '</ul><!-- /wp:list -->'
		);

		$this->assertMatchesRegularExpression(
			'#<li class="cortext-to-do is-checked"><input type="checkbox" class="cortext-to-do__checkbox" aria-labelledby="(cortext-to-do-\d+)" disabled checked /><span class="cortext-to-do__text" id="\1">Done <strong>here</strong></span></li>#',
			$html
		);
		$this->assertMatchesRegularExpression(
			'#<li class="cortext-to-do"><input type="checkbox" class="cortext-to-do__checkbox" aria-labelledby="(cortext-to-do-\d+)" disabled /><span class="cortext-to-do__text" id="\1">Still open</span></li>#',
			$html
		);
	}

	public function test_bullets_stay_as_they_are(): void {
		$markup = '<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>A bullet</li><!-- /wp:list-item --></ul><!-- /wp:list -->';

		$this->assertSame( '<ul class="wp-block-list"><li>A bullet</li></ul>', trim( do_blocks( $markup ) ) );
	}

	public function test_nested_items_stay_outside_the_text(): void {
		$html = do_blocks(
			'<!-- wp:list --><ul class="wp-block-list">'
			. '<!-- wp:list-item {"checked":true,"anchor":"plan"} --><li id="plan">Plan'
			. '<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item {"checked":false} --><li>Step</li><!-- /wp:list-item --></ul><!-- /wp:list -->'
			. '</li><!-- /wp:list-item -->'
			. '</ul><!-- /wp:list -->'
		);

		$this->assertMatchesRegularExpression(
			'#<li class="cortext-to-do is-checked" id="plan"><input type="checkbox" class="cortext-to-do__checkbox" aria-labelledby="(cortext-to-do-\d+)" disabled checked /><span class="cortext-to-do__text" id="\1">Plan</span><ul class="wp-block-list"><li class="cortext-to-do"><input type="checkbox" class="cortext-to-do__checkbox" aria-labelledby="(cortext-to-do-\d+)" disabled /><span class="cortext-to-do__text" id="\2">Step</span></li></ul></li>#',
			$html
		);
	}
}
