import { memo } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, YAxis } from 'recharts';
import type { SparklinePoint } from '../../types/osint';

interface Props {
  data: SparklinePoint[];
}

export const TargetSparkline = memo(function TargetSparkline({ data }: Props) {
  return (
    <div className="h-14 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data}>
          <defs>
            <linearGradient id="bwSpark" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#00D084" stopOpacity={0.28} />
              <stop offset="95%" stopColor="#00D084" stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <YAxis domain={['auto', 'auto']} hide />
          <Tooltip
            contentStyle={{
              backgroundColor: '#090D12',
              border: '1px solid #18212C',
              fontSize: '10px',
              fontFamily: 'JetBrains Mono, monospace',
              color: '#D8E2EC',
            }}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke="#00D084"
            strokeWidth={1.35}
            fill="url(#bwSpark)"
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
});
