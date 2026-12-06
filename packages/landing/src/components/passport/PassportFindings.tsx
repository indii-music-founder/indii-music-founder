import { AlertTriangle, Disc3, ShieldCheck } from 'lucide-react';
import type { DiagnosticReport } from '../../lib/passportEvaluator';

interface PassportFindingsProps {
  report: DiagnosticReport;
  /** The distributor the artist named, if any. */
  distributor: string;
}

/** The Artist Passport report's three next steps and its rights and release cards. */
export default function PassportFindings({ report, distributor }: PassportFindingsProps) {
  return (
    <>
      {/* 3. Top 3 Actionable Next Steps */}
      <div className="p-6 sm:p-8 rounded-2xl bg-[#070709] border border-[#1F222A] space-y-6">
        <div>
          <span className="text-xs font-mono uppercase tracking-widest text-[#FFB800]">
            Your 3-Step Immediate Roadmap
          </span>
          <h3 className="text-xl font-bold text-white mt-1">Recommended Next Actions</h3>
          <p className="text-xs text-[#8A8F9E] mt-0.5">
            Now what? Start with your selected priorities, then review the next relevant business task.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          {report.steps.map((st) => (
            <div key={st.stepNumber} className="p-4 rounded-xl bg-black/60 border border-[#1F222A] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono font-bold text-[#FFB800]">{`STEP 0${st.stepNumber}`}</span>
                <span
                  className="text-[9px] font-mono px-2 py-0.5 rounded"
                  style={{
                    backgroundColor: `${st.departmentColor}15`,
                    color: st.departmentColor,
                    border: `1px solid ${st.departmentColor}30`,
                  }}
                >
                  {st.department}
                </span>
              </div>
              <div className="text-sm font-bold text-white">{st.title}</div>
              <p className="text-[11px] text-[#8A8F9E] leading-relaxed">{st.detail}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Diagnostic Cards Grid */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* 1. Rights & Royalties Card */}
        <div className="p-6 rounded-2xl bg-[#070709] border border-[#1F222A] flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-[#FFC107]">
                Rights & Royalties Health
              </span>
              {report.rights.status === 'warning' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono text-[#FFC107] bg-[#FFC107]/10 border border-[#FFC107]/30">
                  <AlertTriangle className="w-3 h-3" />
                  Collection Gap
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono text-[#00FF66] bg-[#00FF66]/10 border border-[#00FF66]/30">
                  <ShieldCheck className="w-3 h-3" />
                  Foundation Solid
                </span>
              )}
            </div>
            <h3 className="text-lg font-bold text-white mt-3">{report.rights.title}</h3>
            <p className="text-xs text-[#8A8F9E] mt-2 leading-relaxed">
              {report.rights.description}
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-black/60 border border-white/5 text-xs text-white/90 leading-relaxed">
            <span className="font-mono text-[10px] text-[#FFB800] uppercase block mb-1">Observation</span>
            {report.rights.actionRecommendation}
          </div>
        </div>

        {/* 2. Release & Technical Readiness */}
        <div className="p-6 rounded-2xl bg-[#070709] border border-[#1F222A] flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-[#2196F3]">
                Release & Sonic Readiness
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono text-[#2196F3] bg-[#2196F3]/10 border border-[#2196F3]/30">
                <Disc3 className="w-3 h-3" />
                Technical Specs
              </span>
            </div>
            <h3 className="text-lg font-bold text-white mt-3">{report.release.title}</h3>
            <ul className="text-xs text-[#8A8F9E] mt-3 space-y-2">
              {report.release.guidelines.map((guide, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="text-[#2196F3] mt-0.5">•</span>
                  <span className="leading-relaxed">{guide}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="p-3.5 rounded-xl bg-black/60 border border-white/5 text-xs text-white/90">
            <span className="font-mono text-[10px] text-[#2196F3] uppercase block mb-1">
              Distributor Delivery
            </span>
            Connected with {distributor || 'independent channels'}.
          </div>
        </div>
      </div>
    </>
  );
}
