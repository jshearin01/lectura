import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, Code2, Copy, Maximize2, Workflow, X } from 'lucide-react';
import { CodeBlock } from './CodeBlock';

interface MermaidDiagramProps {
  code: string;
  isStreaming?: boolean;
}

type MermaidModule = typeof import('mermaid')['default'];

let mermaidInitPromise: Promise<MermaidModule> | null = null;
let renderCounter = 0;

function loadMermaid(): Promise<MermaidModule> {
  if (!mermaidInitPromise) {
    mermaidInitPromise = import('mermaid').then((mod) => {
      const m = mod.default;
      m.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        flowchart: {
          useMaxWidth: true,
          curve: 'basis',
        },
        sequence: {
          useMaxWidth: true,
        },
        themeVariables: {
          primaryColor: '#faeae4',
          primaryTextColor: '#1a1917',
          primaryBorderColor: '#c85630',
          lineColor: '#56524b',
          secondaryColor: '#e6f1f4',
          secondaryTextColor: '#1a1917',
          secondaryBorderColor: '#1e5b6b',
          tertiaryColor: '#f9f3eb',
          tertiaryTextColor: '#1a1917',
          tertiaryBorderColor: '#d3cbbd',
          background: '#ffffff',
          mainBkg: '#faf8f4',
          nodeBorder: '#c85630',
          clusterBkg: '#f9f3eb',
          clusterBorder: '#d3cbbd',
          titleColor: '#1a1917',
          edgeLabelBackground: '#ffffff',
          fontSize: '13px',
        },
      });
      return m;
    });
  }
  return mermaidInitPromise;
}

export const MermaidDiagram: React.FC<MermaidDiagramProps> = React.memo(
  ({ code, isStreaming = false }) => {
    const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const [svgMarkup, setSvgMarkup] = useState<string>('');
    const [renderError, setRenderError] = useState<string | null>(null);
    const [isRendering, setIsRendering] = useState<boolean>(!isStreaming);
    const [showSource, setShowSource] = useState<boolean>(false);
    const [isExpanded, setIsExpanded] = useState<boolean>(false);
    const [copied, setCopied] = useState<boolean>(false);
    const svgHostRef = useRef<HTMLDivElement | null>(null);
    const modalSvgHostRef = useRef<HTMLDivElement | null>(null);

    const trimmed = code.trim();

    useEffect(() => {
      if (isStreaming || !trimmed) {
        setIsRendering(false);
        return;
      }

      let cancelled = false;
      setIsRendering(true);
      setRenderError(null);

      const renderId = `lectura-mmd-${reactId}-${++renderCounter}`;

      void loadMermaid()
        .then(async (mermaid) => {
          if (cancelled) return;
          const { svg } = await mermaid.render(renderId, trimmed);
          if (cancelled) return;
          setSvgMarkup(svg);
          setRenderError(null);
          setIsRendering(false);
        })
        .catch((err: unknown) => {
          // Clean up any temporary error element Mermaid inserted into document.body
          const stray = document.getElementById(`d${renderId}`) || document.getElementById(renderId);
          stray?.remove();
          if (cancelled) return;
          setSvgMarkup('');
          setRenderError(err instanceof Error ? err.message : 'Unable to render diagram');
          setIsRendering(false);
        });

      return () => {
        cancelled = true;
      };
    }, [trimmed, isStreaming, reactId]);

    // Mount strict-sanitized SVG produced by Mermaid into the container ref
    useEffect(() => {
      if (svgHostRef.current && svgMarkup && !showSource) {
        svgHostRef.current.innerHTML = svgMarkup;
      }
    }, [svgMarkup, showSource]);

    useEffect(() => {
      if (isExpanded && modalSvgHostRef.current && svgMarkup) {
        modalSvgHostRef.current.innerHTML = svgMarkup;
      }
    }, [isExpanded, svgMarkup]);

    const handleCopy = async () => {
      try {
        await navigator.clipboard.writeText(trimmed);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      } catch {
        // ignore clipboard restrictions
      }
    };

    if (isStreaming) {
      return (
        <div className="rich-md-mermaid-card">
          <div className="rich-md-code-header">
            <span className="rich-md-code-lang-label">
              <Workflow size={12} />
              <span>Diagram (rendering...)</span>
            </span>
          </div>
          <pre className="rich-md-mermaid-streaming">
            <code>{code}</code>
          </pre>
        </div>
      );
    }

    if (renderError && !svgMarkup) {
      return (
        <div className="rich-md-mermaid-fallback">
          <div className="rich-md-mermaid-error-note">
            Could not render Mermaid diagram — showing source
          </div>
          <CodeBlock code={trimmed} language="mermaid" />
        </div>
      );
    }

    return (
      <>
        <div className="rich-md-mermaid-card">
          <div className="rich-md-code-header">
            <span className="rich-md-code-lang-label">
              <Workflow size={12} />
              <span>Mermaid Diagram</span>
            </span>
            <div className="rich-md-code-actions">
              <button
                type="button"
                className="rich-md-code-action"
                onClick={() => setShowSource((v) => !v)}
                title={showSource ? 'Show rendered diagram' : 'View Mermaid source'}
                data-action="toggle-mermaid-source"
              >
                {showSource ? <Workflow size={12} /> : <Code2 size={12} />}
                <span>{showSource ? 'Diagram' : 'Code'}</span>
              </button>
              <button
                type="button"
                className="rich-md-code-action"
                onClick={() => void handleCopy()}
                title="Copy Mermaid source"
                data-action="copy-mermaid"
              >
                {copied ? <Check size={12} /> : <Copy size={12} />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
              {svgMarkup && (
                <button
                  type="button"
                  className="rich-md-code-action"
                  onClick={() => setIsExpanded(true)}
                  title="Expand diagram"
                  aria-label="Expand diagram"
                  data-action="expand-mermaid"
                >
                  <Maximize2 size={12} />
                </button>
              )}
            </div>
          </div>

          {showSource ? (
            <pre className="rich-md-mermaid-source">
              <code>{trimmed}</code>
            </pre>
          ) : isRendering && !svgMarkup ? (
            <div className="rich-md-mermaid-loading">Rendering diagram...</div>
          ) : (
            <div
              ref={svgHostRef}
              className="rich-md-mermaid-canvas"
              role="img"
              aria-label="Rendered Mermaid diagram"
            />
          )}
        </div>

        {isExpanded && svgMarkup && (
          <div
            className="modal-backdrop"
            onClick={() => setIsExpanded(false)}
            role="dialog"
            aria-modal="true"
            aria-label="Expanded Mermaid diagram"
          >
            <div
              className="modal-panel rich-md-mermaid-modal"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header">
                <h2 className="modal-title" style={{ fontSize: '1.05rem' }}>
                  Diagram Preview
                </h2>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  onClick={() => setIsExpanded(false)}
                  aria-label="Close diagram preview"
                >
                  <X size={19} />
                </button>
              </div>
              <div className="modal-body">
                <div ref={modalSvgHostRef} className="rich-md-mermaid-modal-canvas" />
              </div>
            </div>
          </div>
        )}
      </>
    );
  }
);

MermaidDiagram.displayName = 'MermaidDiagram';
