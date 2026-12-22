<?php
/**
 * Plugin Name: Cortext desktop MCP
 * Description: Loads WordPress's MCP Adapter for the messages of an AI tool.
 *
 * The desktop snapshot includes the adapter, but nobody can activate a plugin
 * there. The app's own requests never use it, so they don't load it.
 *
 * @package Cortext
 */

if ( defined( 'CORTEXT_DESKTOP_MCP' ) && CORTEXT_DESKTOP_MCP ) {
	require_once WP_PLUGIN_DIR . '/mcp-adapter/mcp-adapter.php';
}
