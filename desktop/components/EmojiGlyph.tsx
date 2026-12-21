/*! Modified by YU for Housekeeper. Display Unicode with the system font. */
import React from 'react';

interface EmojiGlyphProps {
  emoji: string;
  size?: number;
  className?: string;
  title?: string;
}

const EmojiGlyph: React.FC<EmojiGlyphProps> = ({emoji, size = 20, className = '', title}) => (
  <span className={`emoji-font ${className}`} title={title}
    style={{display:'inline-block', fontSize:size, lineHeight:1, verticalAlign:'middle'}}>
    {emoji}
  </span>
);

export default EmojiGlyph;
