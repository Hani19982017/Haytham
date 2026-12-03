import React, { useEffect, useRef } from 'react';
import { cursor } from './agent.js';

/**
 * The assistant's hand on the screen: a pointer with its name that glides to
 * buttons, clicks them (with a ripple) and rings things it points at.
 * Purely visual; the actions themselves are done by agent.ts.
 */
export const AgentLayer: React.FC = () => {
  const pointer = useRef<HTMLDivElement>(null);
  const ripple = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const trail = useRef<HTMLDivElement>(null);

  useEffect(() => {
    cursor.attach({ pointer: pointer.current!, ripple: ripple.current!, ring: ring.current!, note: note.current!, trail: trail.current! });
    return () => cursor.detach();
  }, []);

  return (
    <div className="agent-layer no-print" aria-hidden="true" data-assistant-ui>
      <div ref={trail} className="agent-trail" />
      <div ref={ring} className="agent-ring">
        <div ref={note} className="agent-note" />
      </div>
      <div ref={ripple} className="agent-ripple" />
      <div ref={pointer} className="agent-pointer">
        <svg width="30" height="34" viewBox="0 0 30 34" className="agent-pointer-arrow">
          <defs>
            <linearGradient id="agentPtr" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#ffd54d" />
              <stop offset="1" stopColor="#f0b000" />
            </linearGradient>
          </defs>
          <path d="M3 2 L3 26 L9.5 20.2 L13.6 30.4 L18.2 28.5 L14.2 18.6 L23 18.4 Z" fill="url(#agentPtr)" stroke="#063d23" strokeWidth="2.2" strokeLinejoin="round" />
        </svg>
        <span className="agent-pointer-tag">
          <span className="agent-pointer-dot" />
          Smart Advisor
        </span>
      </div>
    </div>
  );
};
